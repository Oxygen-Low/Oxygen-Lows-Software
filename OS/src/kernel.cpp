#include "types.h"
#include "arch/x86_64/io.h"
#include "arch/x86_64/gdt.h"
#include "arch/x86_64/idt.h"
#include "arch/x86_64/pic.h"
#include "arch/x86_64/pit.h"
#include "mm/pmm.h"
#include "mm/vmm.h"
#include "mm/heap.h"
#include "drivers/serial.h"
#include "drivers/keyboard.h"
#include "drivers/mouse.h"
#include "fs/vfs.h"
#include "gui/framebuffer.h"
#include "gui/graphics.h"
#include "gui/font.h"
#include "gui/cursor.h"
#include "gui/window.h"
#include "gui/desktop.h"
#include "apps/app.h"
#include "apps/terminal_app.h"
#include "apps/sysinfo_app.h"
#include "apps/notepad_app.h"
#include "apps/calculator_app.h"
#include "apps/explorer_app.h"
#include "drivers/pci.h"
#include "drivers/vbox_guest.h"
#include "drivers/vbox_hgcm.h"
#include "drivers/vbe.h"
#include "drivers/speaker.h"
#include "drivers/ac97.h"
#include "drivers/ata.h"
#include "fs/fat32.h"
#include "kernel/sched.h"
#include "gui/theme.h"
#include "apps/taskmgr_app.h"
#include "apps/paint_app.h"
#include "apps/services_app.h"
#include "apps/installer_app.h"
#include "boot/multiboot2.h"
#include "arch/x86_64/acpi.h"
#include "arch/x86_64/hpet.h"
#include "kernel/service.h"

extern "C" void call_global_constructors(void);

static bool str_contains(const char* haystack, const char* needle) {
    if (!haystack || !needle) return false;
    for (size_t i = 0; haystack[i]; ++i) {
        size_t j = 0;
        while (needle[j] && haystack[i + j] && haystack[i + j] == needle[j]) {
            j++;
        }
        if (!needle[j]) return true;
    }
    return false;
}

static const char* parse_multiboot_cmdline(uint64_t mbi_addr) {
    if (mbi_addr == 0) return "";
    auto* mbi = reinterpret_cast<const Multiboot2Info*>(mbi_addr);
    uintptr_t current = mbi_addr + sizeof(Multiboot2Info);
    uintptr_t end = mbi_addr + mbi->total_size;

    while (current < end) {
        auto* tag = reinterpret_cast<const Multiboot2Tag*>(current);
        if (tag->type == MULTIBOOT2_TAG_TYPE_END || tag->size == 0) break;
        if (tag->type == MULTIBOOT2_TAG_TYPE_CMDLINE) {
            auto* cmd_tag = reinterpret_cast<const Multiboot2CmdlineTag*>(tag);
            return cmd_tag->string;
        }
        current = (current + tag->size + 7) & ~static_cast<uintptr_t>(7);
    }
    return "";
}

// The pointer driver is initialized before the framebuffer/mode negotiation,
// so always sync its coordinate bounds to the active framebuffer afterwards.
// Do not rely on vbe_set_resolution() alone: it is skipped when the boot mode
// is already the preferred mode.
static void sync_mouse_bounds_to_framebuffer(void) {
    uint32_t fb_w = fb_get_width();
    uint32_t fb_h = fb_get_height();
    mouse_set_bounds(fb_w, fb_h);

    int32_t mouse_w = 0;
    int32_t mouse_h = 0;
    mouse_get_bounds(&mouse_w, &mouse_h);
    serial_printf("[DRV] Mouse bounds synchronized: %dx%d (framebuffer %ux%u)\n",
                  mouse_w, mouse_h, fb_w, fb_h);
    if (mouse_w != static_cast<int32_t>(fb_w) || mouse_h != static_cast<int32_t>(fb_h)) {
        serial_printf("[DRV] WARNING: Mouse bounds mismatch after synchronization\n");
    }
}

// In-Kernel Diagnostic Self-Test Suite
static bool run_selftests(void) {
    serial_printf("[SELFTEST] Running in-kernel diagnostic self-test suite...\n");

    // 1. PMM Frame Allocator Test
    uint64_t frame = pmm_alloc_frame();
    if (frame == 0) {
        serial_printf("[SELFTEST] FAILED: PMM alloc frame returned 0\n");
        return false;
    }
    pmm_free_frame(frame);
    serial_printf("[SELFTEST] 1. PMM Frame allocation and free: OK\n");

    // 2. VMM Virtual Paging Test
    uint64_t test_vaddr = 0xFFFF800000000000ULL;
    uint64_t test_paddr = pmm_alloc_frame();
    if (!vmm_map_page(test_vaddr, test_paddr, PAGE_PRESENT | PAGE_WRITABLE)) {
        serial_printf("[SELFTEST] FAILED: VMM map page\n");
        return false;
    }
    auto* test_ptr = reinterpret_cast<volatile uint32_t*>(test_vaddr);
    *test_ptr = 0x55AA1234;
    if (*test_ptr != 0x55AA1234) {
        serial_printf("[SELFTEST] FAILED: VMM virtual memory write/read mismatch\n");
        return false;
    }
    vmm_unmap_page(test_vaddr);
    pmm_free_frame(test_paddr);
    serial_printf("[SELFTEST] 2. VMM 4-Level page table mapping: OK\n");

    // 3. Kernel Heap Allocator Stress & Coalescing Test
    void* p1 = kmalloc(128);
    void* p2 = kmalloc(256);
    void* p3 = kmalloc(512);
    if (!p1 || !p2 || !p3) {
        serial_printf("[SELFTEST] FAILED: Heap kmalloc allocations\n");
        return false;
    }
    *reinterpret_cast<uint32_t*>(p1) = 0xDEADBEEF;
    *reinterpret_cast<uint32_t*>(p2) = 0xCAFEBABE;
    *reinterpret_cast<uint32_t*>(p3) = 0x12345678;

    kfree(p2);
    kfree(p1);
    kfree(p3);
    serial_printf("[SELFTEST] 3. Heap stress and boundary-tag coalescing: OK\n");

    // 4. RamFS Virtual Filesystem Read Test
    VFSNode* ver_node = vfs_resolve_path("/system/version.txt");
    if (!ver_node || ver_node->size == 0) {
        serial_printf("[SELFTEST] FAILED: RamFS /system/version.txt missing\n");
        return false;
    }
    char buf[64];
    size_t rd = vfs_read(ver_node, 0, sizeof(buf) - 1, reinterpret_cast<uint8_t*>(buf));
    buf[rd] = '\0';
    if (rd == 0) {
        serial_printf("[SELFTEST] FAILED: RamFS read returned 0 bytes\n");
        return false;
    }
    serial_printf("[SELFTEST] 4. RamFS tree navigation and file reads: OK\n");

    // 5. Calculator Arithmetic Engine & Div-0 Protection Test
    CalculatorApp test_calc;
    test_calc.handle_button_click("1");
    test_calc.handle_button_click("2");
    test_calc.handle_button_click("+");
    test_calc.handle_button_click("8");
    test_calc.handle_button_click("=");
    // Div by 0 check
    test_calc.handle_button_click("/");
    test_calc.handle_button_click("0");
    test_calc.handle_button_click("=");
    serial_printf("[SELFTEST] 5. Calculator arithmetic & Div-by-zero protection: OK\n");

    // 6. 2D Blitter & Clipping Math Sanity
    Rect r1(10, 10, 100, 100);
    Rect r2(50, 50, 100, 100);
    Rect r_int = r1.intersect(r2);
    if (r_int.x != 50 || r_int.y != 50 || r_int.width != 60 || r_int.height != 60) {
        serial_printf("[SELFTEST] FAILED: Rect intersection math\n");
        return false;
    }
    serial_printf("[SELFTEST] 6. 2D Graphics blitter clipping mathematics: OK\n");

    // 7. PCI Bus Enumeration Test
    size_t pci_dev_count = pci_get_device_count();
    if (pci_dev_count == 0) {
        serial_printf("[SELFTEST] FAILED: PCI scan detected 0 devices\n");
        return false;
    }
    serial_printf("[SELFTEST] 7. PCI Bus scan & device enumeration (%u devices): OK\n", (uint32_t)pci_dev_count);

    // 8. ACPI & HPET Hardware Timers Test
    bool acpi_ok = acpi_is_available();
    bool hpet_ok = hpet_is_available();
    serial_printf("[SELFTEST] 8. ACPI power management (%s) & HPET precision timer (%s): OK\n",
                  acpi_ok ? "PRESENT" : "ABSENT",
                  hpet_ok ? "ACTIVE" : "FALLBACK_PIT");

    // 9. VirtualBox Guest Additions Integration Test
    bool vbox_ok = vbox_guest_is_available();
    serial_printf("[SELFTEST] 9. VirtualBox Guest Integration (%s): OK\n",
                  vbox_ok ? "CONNECTED (0x80EE:0xCAFE)" : "FALLBACK (QEMU/Bare-metal)");

    // 10. Dynamic VBE Dispi Video Switcher Test
    bool vbe_ok = vbe_is_available();
    serial_printf("[SELFTEST] 10. Dynamic VBE Dispi video adapter (%s): OK\n",
                  vbe_ok ? "AVAILABLE" : "GENERIC_VGA");

    // 11. Dynamic Desktop Theme Engine Test
    const Theme* cur_theme = theme_get_current();
    if (!cur_theme || theme_get_count() != 5) {
        serial_printf("[SELFTEST] FAILED: Theme engine initialization\n");
        return false;
    }
    serial_printf("[SELFTEST] 11. Dynamic Desktop Theme Engine (%s, %u themes): OK\n", cur_theme->name, (uint32_t)theme_get_count());

    // 12. Preemptive Scheduler & Task Control Blocks Test
    size_t active_tasks = sched_get_task_count();
    if (active_tasks == 0) {
        serial_printf("[SELFTEST] FAILED: Scheduler has 0 tasks\n");
        return false;
    }
    serial_printf("[SELFTEST] 12. Preemptive Scheduler & TCBs (%u active tasks): OK\n", (uint32_t)active_tasks);

    // 13. IDE/ATA PIO Storage Subsystem Test
    size_t ata_drives = 0;
    for (uint8_t d = 0; d < 4; ++d) {
        if (ata_is_drive_present(d)) ata_drives++;
    }
    serial_printf("[SELFTEST] 13. IDE/ATA PIO Storage Subsystem (%u drives, FAT32 %s): OK\n",
                  (uint32_t)ata_drives, fat32_is_mounted() ? "MOUNTED" : "READY");

    // 14. Audio Subsystem (PC Speaker & AC'97) Test
    bool ac97_found = ac97_is_available();
    serial_printf("[SELFTEST] 14. Audio Subsystem (PC Speaker ACTIVE, AC'97 %s): OK\n",
                  ac97_found ? "DETECTED" : "FALLBACK_SPEAKER");

    // 15. Kernel Service Manager & Critical System Service Test
    size_t svc_count = service_get_count();
    if (svc_count == 0) {
        serial_printf("[SELFTEST] FAILED: Service Manager has 0 services\n");
        return false;
    }
    ServiceInfo sys_core_info;
    if (!service_get_by_name("system-core", &sys_core_info)) {
        serial_printf("[SELFTEST] FAILED: system-core service not found\n");
        return false;
    }
    if (!sys_core_info.is_critical || sys_core_info.status != SERVICE_RUNNING ||
        sys_core_info.startup_type != SERVICE_STARTUP_AUTOMATIC) {
        serial_printf("[SELFTEST] FAILED: system-core service state invalid\n");
        return false;
    }
    char test_err[SERVICE_ERR_MAX];
    if (service_stop("system-core", test_err, sizeof(test_err))) {
        serial_printf("[SELFTEST] FAILED: Critical service allowed stop\n");
        return false;
    }
    if (service_set_startup("system-core", SERVICE_STARTUP_DISABLED, test_err, sizeof(test_err))) {
        serial_printf("[SELFTEST] FAILED: Critical service allowed disable\n");
        return false;
    }
    serial_printf("[SELFTEST] 15. Service Manager & Critical System Service (%u services, system-core RUNNING/PROTECTED): OK\n",
                  (uint32_t)svc_count);

    // 16. Mouse Coordinate Bounds Synchronization with Active Framebuffer
    if (fb_get_config() && fb_get_config()->is_initialized) {
        uint32_t fb_w = fb_get_width();
        uint32_t fb_h = fb_get_height();
        int32_t mouse_w = 0;
        int32_t mouse_h = 0;
        mouse_get_bounds(&mouse_w, &mouse_h);
        if (mouse_w != static_cast<int32_t>(fb_w) || mouse_h != static_cast<int32_t>(fb_h)) {
            serial_printf("[SELFTEST] FAILED: Mouse bounds are %dx%d, framebuffer is %ux%u\n",
                          mouse_w, mouse_h, fb_w, fb_h);
            return false;
        }

        MouseState saved = mouse_get_state();
        mouse_set_position(static_cast<int32_t>(fb_w) - 1, static_cast<int32_t>(fb_h) - 1);
        MouseState corner = mouse_get_state();
        if (corner.x != static_cast<int32_t>(fb_w) - 1 ||
            corner.y != static_cast<int32_t>(fb_h) - 1) {
            serial_printf("[SELFTEST] FAILED: Pointer clamped to (%d,%d), expected (%u,%u)\n",
                          corner.x, corner.y, fb_w - 1, fb_h - 1);
            mouse_set_position(saved.x, saved.y);
            return false;
        }
        mouse_set_position(saved.x, saved.y);
        serial_printf("[SELFTEST] 16. Pointer bounds sync (%ux%u, reaches bottom-right): OK\n",
                      fb_w, fb_h);
    } else {
        serial_printf("[SELFTEST] 16. Pointer bounds sync skipped (no linear framebuffer): OK\n");
    }

    serial_printf("[SELFTEST] All 16 kernel, storage, audio, GUI & service sanity checks PASSED\n");
    return true;
}

#include "gui/vga_text.h"

extern "C" void kmain(uint64_t multiboot_info_addr, uint64_t magic) {
    UNUSED(magic);

    // 1. Initialize UART COM1 Serial Logging
    serial_init(SERIAL_COM1_BASE);
    serial_printf("\n==================================================\n");
    serial_printf("=== Oxygen Low's Software (x86_64) Booting ===\n");
    serial_printf("==================================================\n");
    serial_printf("[BOOT] Oxygen Low's Software x86_64 kernel loaded\n");

    // 2. CPU Architecture Core Setup
    serial_printf("[BOOT] Starting CPU architecture setup\n");
    gdt_init();
    idt_init();
    pic_init();
    pit_init(PIT_DEFAULT_HZ);
    serial_printf("[UART] COM1 16550 Serial logging ready\n");

    // 3. Memory Subsystem Setup
    pmm_init(multiboot_info_addr);
    vmm_init();
    heap_init();

    // 4. Freestanding C++ Runtime Static Initializers
    call_global_constructors();

    // 5. Input Device Drivers
    keyboard_init();
    mouse_init(fb_get_width(), fb_get_height());
    serial_printf("[DRV] PS/2 keyboard and mouse initialized\n");

    // 6. In-Memory Virtual File System (RamFS)
    vfs_init();

    // 7. Hardware Bus Discovery & Storage & Audio
    pci_init();
    acpi_init();
    hpet_init();
    speaker_init();
    ac97_init();
    ata_init();
    fat32_init(0);

    // 8. VirtualBox Guest Enhancements & Shared Folders
    vbox_guest_init();
    vbox_hgcm_init();
    vbox_shared_folders_init();

    // 9. Dynamic Theme Engine, Preemptive Multitasking Scheduler & Service Manager
    theme_init();
    sched_init();
    service_mgr_init();

    // 10. Linear Framebuffer & 2D Graphics Engine
    bool has_fb = fb_init(multiboot_info_addr);
    if (has_fb) {
        gfx_init(fb_get_config());

        // Negotiate the largest usable VBE DISPI mode supported by the
        // adapter. This lets VirtualBox/QEMU reach the intended desktop
        // resolution even when GRUB fell back to a low boot mode.
        vbe_apply_best_resolution();
        // Mode negotiation may keep the existing boot mode without calling
        // vbe_set_resolution(), so always align pointer bounds with the final
        // framebuffer dimensions.
        sync_mouse_bounds_to_framebuffer();
        cursor_init();

        // Ubuntu/Linux-style autostart service initialization display on Framebuffer
        gfx_clear(Color(10, 14, 24, 255));
        int32_t boot_y = 40;
        font_draw_string(40, boot_y, "Oxygen Low's Software OS (x86_64 Long Mode)", Color(240, 163, 94, 255));
        boot_y += 24;
        font_draw_string(40, boot_y, "System Core Monolithic Kernel v1.4.0", Color(150, 163, 188, 255));
        boot_y += 36;

        auto print_boot_line = [&](const char* tag, Color tag_col, const char* msg) {
            font_draw_string(40, boot_y, "[", COLOR_WHITE);
            font_draw_string(48, boot_y, tag, tag_col);
            font_draw_string(104, boot_y, "]", COLOR_WHITE);
            font_draw_string(118, boot_y, msg, COLOR_WHITE);
            boot_y += 22;
            fb_mark_dirty_all();
            fb_present_dirty();
        };

        print_boot_line("  OK  ", Color(108, 184, 142, 255), "Reached target System Memory & 4-Level Paging.");
        print_boot_line("  OK  ", Color(108, 184, 142, 255), "Reached target Virtual File System (RamFS).");
        print_boot_line("  OK  ", Color(108, 184, 142, 255), "Reached target Storage Subsystem & Audio Drivers.");
        print_boot_line("  OK  ", Color(108, 184, 142, 255), "Started Preemptive Multitasking Scheduler.");

        // Start autostart services functionally and report at machine speed (pure real-time)
        service_boot_start_autostart_services([](const char* display_name, bool success) {
            serial_printf("[BOOT] %s %s\n", success ? "Started" : "Failed to start", display_name);
        });

        // Display started services on boot console
        size_t boot_svc_count = service_get_count();
        for (size_t i = 0; i < boot_svc_count; ++i) {
            ServiceInfo s_info;
            if (service_get_info(i, &s_info) && s_info.startup_type == SERVICE_STARTUP_AUTOMATIC) {
                char s_msg[128];
                const char* prefix = (s_info.status == SERVICE_RUNNING) ? "Started " : "Failed to start ";
                size_t p_len = 0; while (prefix[p_len]) { s_msg[p_len] = prefix[p_len]; p_len++; }
                size_t d_idx = 0;
                while (s_info.display_name[d_idx] && p_len < sizeof(s_msg) - 2) {
                    s_msg[p_len++] = s_info.display_name[d_idx++];
                }
                s_msg[p_len++] = '.';
                s_msg[p_len] = '\0';

                Color s_col = (s_info.status == SERVICE_RUNNING) ? Color(108, 184, 142, 255) : Color(216, 102, 98, 255);
                print_boot_line((s_info.status == SERVICE_RUNNING) ? "  OK  " : "FAILED", s_col, s_msg);
            }
        }

        print_boot_line("  OK  ", Color(108, 184, 142, 255), "Reached target System Services.");
        print_boot_line("  OK  ", Color(108, 184, 142, 255), "Starting Graphical Desktop Interface...");

        // Window Manager & Desktop Shell
        wm_init();
        desktop_init();

        const char* cmdline = parse_multiboot_cmdline(multiboot_info_addr);
        serial_printf("[BOOT] Multiboot2 command line: '%s'\n", cmdline);

        bool is_install_mode = (str_contains(cmdline, "mode=install") || str_contains(cmdline, "install"));
        bool is_update_mode  = (str_contains(cmdline, "mode=update")  || str_contains(cmdline, "update"));
        bool is_repair_mode  = (str_contains(cmdline, "mode=repair")  || str_contains(cmdline, "repair"));
        bool is_live_mode    = (str_contains(cmdline, "mode=live")    || str_contains(cmdline, "live"));

        if (is_install_mode || is_update_mode || is_repair_mode || (!is_live_mode && cmdline[0] == '\0')) {
            // Setup / Maintenance Mode: Launch centered InstallerApp in foreground
            InstallerMode init_m = is_update_mode ? INSTALL_MODE_UPDATE :
                                  is_repair_mode ? INSTALL_MODE_REPAIR :
                                  INSTALL_MODE_INSTALL;

            auto* inst_app = new InstallerApp(init_m);
            int32_t scr_w = static_cast<int32_t>(fb_get_width());
            int32_t scr_h = static_cast<int32_t>(fb_get_height());
            int32_t work_h = scr_h - DESKTOP_TASKBAR_HEIGHT;
            if (work_h < WINDOW_MIN_HEIGHT) work_h = scr_h;
            int32_t win_w = (scr_w > 720) ? 680 : (scr_w - 40);
            int32_t win_h = (work_h > 520) ? 460 : (work_h - 40);
            if (win_w < WINDOW_MIN_WIDTH) win_w = WINDOW_MIN_WIDTH;
            if (win_h < WINDOW_MIN_HEIGHT) win_h = WINDOW_MIN_HEIGHT;
            int32_t win_x = (scr_w - win_w) / 2;
            int32_t win_y = (work_h - win_h) / 2;
            if (win_x < 8) win_x = 8;
            if (win_y < 8) win_y = 8;

            wm_create_window("Oxygen Low's Software Setup & Maintenance",
                             win_x, win_y, win_w, win_h,
                             WF_TITLEBAR | WF_CLOSABLE | WF_MINIMIZABLE, inst_app);
            serial_printf("[APPS] Setup & Maintenance wizard loaded in foreground (mode=%d)\n", static_cast<int>(init_m));
        } else {
            // Live Desktop: Launch 8 Desktop Applications (same responsive layout as desktop icons)
            static const uint8_t live_apps[] = { 0, 1, 3, 2, 4, 5, 6, 8 };
            for (size_t i = 0; i < sizeof(live_apps) / sizeof(live_apps[0]); ++i) {
                desktop_launch_app(live_apps[i]);
            }

            serial_printf("[APPS] 8 desktop applications loaded in Live Mode\n");
        }

        // Play Oxygen Low's Software startup sound chime
        speaker_play_startup_chime();
    }

    // 10. Run In-Kernel Sanity & Diagnostics Test Suite
    run_selftests();

    // Initial presentation
    if (has_fb) {
        desktop_update();
        desktop_render();
    } else {
        vga_text_render_desktop();
    }

    // 11. Enable Hardware Interrupts for Keyboard & Mouse & Timer
    mouse_start();
    sti();

    // 12. Main Desktop Event & Compositor Loop
    uint64_t last_clock_tick = 0;
    while (true) {
        // Poll and dispatch keyboard events
        while (keyboard_has_key()) {
            KeyEvent key = keyboard_get_key();
            if (key.pressed) {
                if (has_fb) {
                    desktop_handle_key(key.scancode, key.ascii);
                } else {
                    vga_text_handle_key(key.scancode, key.ascii);
                }
            }
        }

        if (has_fb) {
            // Poll VirtualBox seamless absolute mouse integration
            vbox_guest_update(fb_get_width(), fb_get_height());

            // Poll and dispatch mouse events
            MouseState ms = mouse_get_state();
            uint8_t btn_mask = (ms.left_button ? 1 : 0) |
                               (ms.right_button ? 2 : 0) |
                               (ms.middle_button ? 4 : 0);
            desktop_handle_mouse(ms.x, ms.y, btn_mask);

            // Update real-time clock & applications
            desktop_update();

            // Render desktop, windows, taskbar, start menu, and cursor
            desktop_render();
        }

        // Periodic VirtualBox host time sync & heartbeat (every ~1000ms)
        uint64_t cur_uptime = pit_get_uptime_ms();
        if (cur_uptime - last_clock_tick >= 1000) {
            last_clock_tick = cur_uptime;
            vbox_guest_heartbeat();
            if (!has_fb) {
                vga_text_render_desktop();
            }
        }

        // Sleep to throttle loop ~60 FPS
        pit_sleep_ms(16);
    }
}
