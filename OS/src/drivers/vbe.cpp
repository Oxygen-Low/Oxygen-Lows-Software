#include "drivers/vbe.h"
#include "arch/x86_64/io.h"
#include "gui/framebuffer.h"
#include "gui/graphics.h"
#include "gui/cursor.h"
#include "gui/desktop.h"
#include "gui/window.h"
#include "drivers/mouse.h"
#include "drivers/serial.h"

namespace {

bool g_vbe_probed = false;
bool g_vbe_available = false;
uint16_t g_vbe_version = 0;

struct ModeCandidate {
    uint32_t width;
    uint32_t height;
    uint32_t bpp;
};

// Ordered from largest/preferred to safelower fallbacks. The kernel selects
// the first candidate supported by VBE caps, video memory, and buffer limits.
static const ModeCandidate g_mode_candidates[] = {
    { 1600, 1200, 32 },
    { 1920, 1080, 32 },
    { 1440,  900, 32 },
    { 1366,  768, 32 },
    { 1280, 1024, 32 },
    { 1280,  720, 32 },
    { 1024,  768, 32 },
    {  800,  600, 32 },
    {  640,  480, 32 },
};

void vbe_restore_hardware(uint32_t width, uint32_t height, uint32_t bpp, uint16_t enable) {
    vbe_write(VBE_DISPI_INDEX_ENABLE, VBE_DISPI_DISABLED);
    vbe_write(VBE_DISPI_INDEX_XRES, static_cast<uint16_t>(width));
    vbe_write(VBE_DISPI_INDEX_YRES, static_cast<uint16_t>(height));
    vbe_write(VBE_DISPI_INDEX_BPP, static_cast<uint16_t>(bpp));
    vbe_write(VBE_DISPI_INDEX_ENABLE, enable);
}

} // anonymous namespace

extern "C" {

void vbe_write(uint16_t index, uint16_t data) {
    outw(VBE_DISPI_IOPORT_INDEX, index);
    outw(VBE_DISPI_IOPORT_DATA, data);
}

uint16_t vbe_read(uint16_t index) {
    outw(VBE_DISPI_IOPORT_INDEX, index);
    return inw(VBE_DISPI_IOPORT_DATA);
}

bool vbe_is_available(void) {
    if (g_vbe_probed) {
        return g_vbe_available;
    }

    g_vbe_probed = true;
    
    // Probe by writing ID4 and reading back supported ID
    vbe_write(VBE_DISPI_INDEX_ID, VBE_DISPI_ID4);
    uint16_t id = vbe_read(VBE_DISPI_INDEX_ID);

    if (id >= VBE_DISPI_ID0 && id <= VBE_DISPI_ID5) {
        g_vbe_available = true;
        g_vbe_version = id;
        serial_printf("[VBE] Bochs/VirtualBox VBE Dispi adapter detected (Version 0x%04x)\n", id);
    } else {
        g_vbe_available = false;
        g_vbe_version = 0;
        serial_printf("[VBE] Bochs/VirtualBox VBE Dispi adapter not available\n");
    }

    return g_vbe_available;
}

uint16_t vbe_get_version(void) {
    if (!g_vbe_probed) {
        vbe_is_available();
    }
    return g_vbe_version;
}

void vbe_get_resolution(uint32_t* width, uint32_t* height, uint32_t* bpp) {
    if (!vbe_is_available()) {
        if (width)  *width = 0;
        if (height) *height = 0;
        if (bpp)    *bpp = 0;
        return;
    }

    if (width)  *width = vbe_read(VBE_DISPI_INDEX_XRES);
    if (height) *height = vbe_read(VBE_DISPI_INDEX_YRES);
    if (bpp)    *bpp = vbe_read(VBE_DISPI_INDEX_BPP);
}

uint64_t vbe_get_video_memory_bytes(void) {
    if (!vbe_is_available()) return 0;
    uint16_t blocks_64k = vbe_read(VBE_DISPI_INDEX_VIDEO_MEMORY_64K);
    return static_cast<uint64_t>(blocks_64k) * 64ULL * 1024ULL;
}

bool vbe_get_caps(uint32_t* max_width, uint32_t* max_height, uint32_t* max_bpp) {
    if (!vbe_is_available()) return false;

    uint16_t saved_enable = vbe_read(VBE_DISPI_INDEX_ENABLE);
    vbe_write(VBE_DISPI_INDEX_ENABLE, VBE_DISPI_GETCAPS);

    uint32_t w = vbe_read(VBE_DISPI_INDEX_XRES);
    uint32_t h = vbe_read(VBE_DISPI_INDEX_YRES);
    uint32_t b = vbe_read(VBE_DISPI_INDEX_BPP);

    // Restore the adapter state exactly as it was before querying caps.
    vbe_write(VBE_DISPI_INDEX_ENABLE, saved_enable);

    if (w < 640 || h < 480 || w > 8192 || h > 8192) return false;
    if (b != 16 && b != 24 && b != 32) return false;

    if (max_width)  *max_width = w;
    if (max_height) *max_height = h;
    if (max_bpp)    *max_bpp = b;
    return true;
}

bool vbe_set_resolution(uint32_t width, uint32_t height, uint32_t bpp, bool clear_mem) {
    if (!vbe_is_available()) {
        serial_printf("[VBE] Cannot set resolution: VBE Dispi not available\n");
        return false;
    }

    if (width == 0 || height == 0 || (bpp != 16 && bpp != 24 && bpp != 32)) {
        serial_printf("[VBE] Invalid resolution requested: %ux%u @ %ubpp\n", width, height, bpp);
        return false;
    }

    if (!fb_mode_fits_buffers(width, height, bpp)) {
        serial_printf("[VBE] Rejected resolution %ux%u @ %ubpp: exceeds VRAM/buffer capacity\n",
                      width, height, bpp);
        return false;
    }

    uint32_t old_w = vbe_read(VBE_DISPI_INDEX_XRES);
    uint32_t old_h = vbe_read(VBE_DISPI_INDEX_YRES);
    uint32_t old_bpp = vbe_read(VBE_DISPI_INDEX_BPP);
    uint16_t old_enable = vbe_read(VBE_DISPI_INDEX_ENABLE);

    serial_printf("[VBE] Switching resolution to %ux%u @ %ubpp...\n", width, height, bpp);

    // 1. Disable VBE adapter during reconfiguration
    vbe_write(VBE_DISPI_INDEX_ENABLE, VBE_DISPI_DISABLED);

    // 2. Configure video geometry and color depth
    vbe_write(VBE_DISPI_INDEX_XRES, (uint16_t)width);
    vbe_write(VBE_DISPI_INDEX_YRES, (uint16_t)height);
    vbe_write(VBE_DISPI_INDEX_BPP, (uint16_t)bpp);

    // 3. Enable linear framebuffer with optional memory preservation
    uint16_t enable_flags = VBE_DISPI_ENABLED | VBE_DISPI_LFB_ENABLED;
    if (!clear_mem) {
        enable_flags |= VBE_DISPI_NOCLEARMEM;
    }
    vbe_write(VBE_DISPI_INDEX_ENABLE, enable_flags);

    // 4. Verify the adapter actually accepted the requested mode. Some
    // adapters silently clamp unsupported sizes.
    uint32_t actual_w = vbe_read(VBE_DISPI_INDEX_XRES);
    uint32_t actual_h = vbe_read(VBE_DISPI_INDEX_YRES);
    uint32_t actual_bpp = vbe_read(VBE_DISPI_INDEX_BPP);
    if (actual_w != width || actual_h != height || actual_bpp != bpp) {
        serial_printf("[VBE] Adapter rejected %ux%u @ %ubpp (reported %ux%u @ %ubpp); restoring %ux%u\n",
                      width, height, bpp, actual_w, actual_h, actual_bpp, old_w, old_h);
        if (old_w >= 640 && old_h >= 480) {
            vbe_restore_hardware(old_w, old_h, old_bpp, old_enable);
        }
        return false;
    }

    // 5. Allocate the new backbuffer and update the kernel framebuffer config.
    if (!fb_apply_mode(width, height, bpp)) {
        serial_printf("[VBE] Failed to apply mode buffers; restoring %ux%u\n", old_w, old_h);
        if (old_w >= 640 && old_h >= 480) {
            vbe_restore_hardware(old_w, old_h, old_bpp, old_enable);
        }
        return false;
    }

    // Refresh every subsystem that cached screen geometry.
    mouse_set_bounds(width, height);
    gfx_reset_clip_rect();
    cursor_init();
    wm_on_resolution_changed();
    desktop_mark_dirty();

    serial_printf("[VBE] Resolution set successfully: %ux%u @ %ubpp\n", width, height, bpp);
    return true;
}

bool vbe_apply_best_resolution(void) {
    if (!vbe_is_available()) return false;

    uint32_t cur_w = 0, cur_h = 0, cur_bpp = 0;
    vbe_get_resolution(&cur_w, &cur_h, &cur_bpp);
    if (cur_w == 0 || cur_h == 0) return false;

    uint32_t max_w = 1920, max_h = 1200, max_bpp = 32;
    bool have_caps = vbe_get_caps(&max_w, &max_h, &max_bpp);
    if (!have_caps) {
        // Conservative fallback caps; vbe_set_resolution still verifies the
        // adapter readback before accepting any mode.
        max_w = 1920;
        max_h = 1200;
        max_bpp = 32;
        serial_printf("[VBE] GETCAPS unavailable; probing candidate modes directly\n");
    } else {
        serial_printf("[VBE] Adapter caps: max %ux%u @ %ubpp\n", max_w, max_h, max_bpp);
    }

    uint64_t vram_bytes = fb_get_vram_capacity();
    uint64_t cur_pixels = static_cast<uint64_t>(cur_w) * cur_h;

    for (size_t i = 0; i < sizeof(g_mode_candidates) / sizeof(g_mode_candidates[0]); ++i) {
        const ModeCandidate& c = g_mode_candidates[i];
        if (c.width > max_w || c.height > max_h || c.bpp > max_bpp) continue;

        uint64_t framebuffer_bytes = static_cast<uint64_t>(c.width) * c.height * (c.bpp / 8);
        if (framebuffer_bytes > vram_bytes) continue;

        uint64_t candidate_pixels = static_cast<uint64_t>(c.width) * c.height;
        if (candidate_pixels < cur_pixels) {
            // The current mode is already larger than anything this adapter
            // supports; keep what GRUB gave us.
            break;
        }
        if (c.width == cur_w && c.height == cur_h && c.bpp == cur_bpp) {
            serial_printf("[VBE] Boot resolution already optimal: %ux%u @ %ubpp\n",
                          cur_w, cur_h, cur_bpp);
            return true;
        }

        if (vbe_set_resolution(c.width, c.height, c.bpp)) {
            return true;
        }
    }

    serial_printf("[VBE] Keeping existing boot resolution %ux%u @ %ubpp\n", cur_w, cur_h, cur_bpp);
    return false;
}

bool vbe_set_bank(uint16_t bank) {
    if (!vbe_is_available()) return false;
    vbe_write(VBE_DISPI_INDEX_BANK, bank);
    return true;
}

void vbe_set_offset(uint16_t x_offset, uint16_t y_offset) {
    if (!vbe_is_available()) return;
    vbe_write(VBE_DISPI_INDEX_X_OFFSET, x_offset);
    vbe_write(VBE_DISPI_INDEX_Y_OFFSET, y_offset);
}

} // extern "C"
