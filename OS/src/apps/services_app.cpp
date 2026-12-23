#include "apps/services_app.h"
#include "gui/font.h"
#include "gui/window.h"
#include "gui/theme.h"
#include "gui/graphics.h"
#include "arch/x86_64/pit.h"

namespace {

void str_copy_safe(char* dest, const char* src, size_t max_len) {
    if (!dest || !src || max_len == 0) return;
    size_t i = 0;
    while (src[i] && i < max_len - 1) {
        dest[i] = src[i];
        i++;
    }
    dest[i] = '\0';
}

} // anonymous namespace

ServicesApp::ServicesApp()
    : m_window(nullptr), m_selected_index(0), m_status_color(COLOR_WHITE), m_last_refresh_ms(0) {
    str_copy_safe(m_status_message, "Ready. Select a service to inspect or control.", sizeof(m_status_message));
}

ServicesApp::~ServicesApp() {}

void ServicesApp::on_init(Window* window) {
    m_window = window;
    m_last_refresh_ms = pit_get_uptime_ms();
    m_selected_index = 0;
}

void ServicesApp::set_status(const char* msg, Color col) {
    str_copy_safe(m_status_message, msg, sizeof(m_status_message));
    m_status_color = col;
    if (m_window) m_window->is_dirty = true;
}

void ServicesApp::on_resize(int32_t width, int32_t height) {
    UNUSED(width);
    UNUSED(height);
    if (m_window) m_window->is_dirty = true;
}

void ServicesApp::on_update(void) {
    uint64_t now = pit_get_uptime_ms();
    if (now - m_last_refresh_ms >= 1000) {
        m_last_refresh_ms = now;
        if (m_window) m_window->is_dirty = true;
    }
}

void ServicesApp::on_mouse_down(int32_t local_x, int32_t local_y, uint8_t buttons) {
    UNUSED(buttons);
    size_t svc_count = service_get_count();

    // 1. Toolbar Buttons (y: 6 to 30)
    if (local_y >= 6 && local_y <= 30) {
        // [Start] (x: 8 to 80)
        if (local_x >= 8 && local_x <= 80) {
            if (m_selected_index >= 0 && static_cast<size_t>(m_selected_index) < svc_count) {
                ServiceInfo info;
                if (service_get_info(static_cast<size_t>(m_selected_index), &info)) {
                    char err[SERVICE_ERR_MAX];
                    if (service_start(info.name, err, sizeof(err))) {
                        set_status("Service started successfully.", Color(108, 184, 142, 255));
                    } else {
                        set_status(err[0] ? err : "Failed to start service.", Color(216, 102, 98, 255));
                    }
                }
            }
            return;
        }

        // [Stop] (x: 88 to 160)
        if (local_x >= 88 && local_x <= 160) {
            if (m_selected_index >= 0 && static_cast<size_t>(m_selected_index) < svc_count) {
                ServiceInfo info;
                if (service_get_info(static_cast<size_t>(m_selected_index), &info)) {
                    char err[SERVICE_ERR_MAX];
                    if (service_stop(info.name, err, sizeof(err))) {
                        set_status("Service stopped successfully.", Color(108, 184, 142, 255));
                    } else {
                        set_status(err[0] ? err : "Cannot stop service.", Color(216, 102, 98, 255));
                    }
                }
            }
            return;
        }

        // [Toggle Startup] (x: 168 to 280)
        if (local_x >= 168 && local_x <= 280) {
            if (m_selected_index >= 0 && static_cast<size_t>(m_selected_index) < svc_count) {
                ServiceInfo info;
                if (service_get_info(static_cast<size_t>(m_selected_index), &info)) {
                    ServiceStartupType new_type = (info.startup_type == SERVICE_STARTUP_AUTOMATIC)
                                                    ? SERVICE_STARTUP_DISABLED
                                                    : SERVICE_STARTUP_AUTOMATIC;
                    char err[SERVICE_ERR_MAX];
                    if (service_set_startup(info.name, new_type, err, sizeof(err))) {
                        if (new_type == SERVICE_STARTUP_AUTOMATIC) {
                            set_status("Startup set to Automatic (starts on boot).", Color(108, 184, 142, 255));
                        } else {
                            set_status("Startup set to Disabled (prevented from starting).", Color(232, 178, 88, 255));
                        }
                    } else {
                        set_status(err[0] ? err : "Cannot change startup setting.", Color(216, 102, 98, 255));
                    }
                }
            }
            return;
        }

        // [Refresh] (x: 288 to 360)
        if (local_x >= 288 && local_x <= 360) {
            set_status("Service table refreshed.", Color(240, 163, 94, 255));
            return;
        }
    }

    // 2. Table Rows (y: 62 downwards, row height: 22)
    int32_t table_y = 62;
    if (local_y >= table_y && local_y < table_y + static_cast<int32_t>(svc_count * 22)) {
        int32_t row = (local_y - table_y) / 22;
        if (row >= 0 && row < static_cast<int32_t>(svc_count)) {
            m_selected_index = row;
            ServiceInfo info;
            if (service_get_info(static_cast<size_t>(m_selected_index), &info)) {
                if (info.is_critical) {
                    set_status("System-critical service: Manages core system. Cannot be cancelled.", Color(232, 178, 88, 255));
                } else {
                    set_status("Service selected. Use toolbar buttons to control.", COLOR_WHITE);
                }
            }
            if (m_window) m_window->is_dirty = true;
            return;
        }
    }
}

void ServicesApp::on_key_down(uint8_t scancode, char ascii) {
    UNUSED(ascii);
    size_t count = service_get_count();
    if (scancode == 0x48) { // Up arrow
        if (m_selected_index > 0) {
            m_selected_index--;
            if (m_window) m_window->is_dirty = true;
        }
    } else if (scancode == 0x50) { // Down arrow
        if (m_selected_index < static_cast<int32_t>(count) - 1) {
            m_selected_index++;
            if (m_window) m_window->is_dirty = true;
        }
    }
}

void ServicesApp::on_paint(const Rect& client_area) {
    const Theme* theme = theme_get_current();
    size_t svc_count = service_get_count();

    // Background
    gfx_fill_rect(client_area.x, client_area.y, client_area.width, client_area.height, theme->panel_bg);

    // 1. Toolbar Header (y: 0 to 36)
    int32_t tb_h = 36;
    gfx_fill_rect(client_area.x, client_area.y, client_area.width, tb_h, Color(18, 25, 41, 255));
    gfx_fill_rect(client_area.x, client_area.y + tb_h - 1, client_area.width, 1, theme->window_border_active);

    // Toolbar Buttons
    // [Start]
    gfx_fill_rounded_rect(client_area.x + 8, client_area.y + 6, 72, 24, 6, Color(48, 108, 82, 255));
    gfx_draw_rounded_rect(client_area.x + 8, client_area.y + 6, 72, 24, 6, Color(108, 184, 142, 255));
    font_draw_string(client_area.x + 24, client_area.y + 10, "Start", COLOR_WHITE);

    // [Stop]
    bool selected_critical = false;
    if (m_selected_index >= 0 && static_cast<size_t>(m_selected_index) < svc_count) {
        ServiceInfo sel_info;
        if (service_get_info(static_cast<size_t>(m_selected_index), &sel_info)) {
            selected_critical = sel_info.is_critical;
        }
    }
    Color stop_bg = selected_critical ? Color(42, 52, 74, 255) : Color(136, 64, 62, 255);
    Color stop_bdr = selected_critical ? Color(68, 84, 114, 255) : Color(216, 102, 98, 255);
    gfx_fill_rounded_rect(client_area.x + 88, client_area.y + 6, 72, 24, 6, stop_bg);
    gfx_draw_rounded_rect(client_area.x + 88, client_area.y + 6, 72, 24, 6, stop_bdr);
    font_draw_string(client_area.x + 106, client_area.y + 10, "Stop", COLOR_WHITE);

    // [Toggle Startup]
    Color startup_btn_bg = selected_critical ? Color(40, 49, 68, 255) : Color(192, 116, 78, 255);
    Color startup_bdr = selected_critical ? Color(68, 84, 114, 255) : Color(240, 163, 94, 255);
    gfx_fill_rounded_rect(client_area.x + 168, client_area.y + 6, 112, 24, 6, startup_btn_bg);
    gfx_draw_rounded_rect(client_area.x + 168, client_area.y + 6, 112, 24, 6, startup_bdr);
    font_draw_string(client_area.x + 178, client_area.y + 10, "Toggle Startup", COLOR_WHITE);

    // [Refresh]
    gfx_fill_rounded_rect(client_area.x + 288, client_area.y + 6, 72, 24, 6, Color(24, 32, 52, 255));
    gfx_draw_rounded_rect(client_area.x + 288, client_area.y + 6, 72, 24, 6, Color(68, 84, 114, 255));
    font_draw_string(client_area.x + 300, client_area.y + 10, "Refresh", COLOR_WHITE);

    // Right-aligned summary (hidden on narrow windows to avoid toolbar overlap)
    if (client_area.width >= 600) {
        font_printf(client_area.x + client_area.width - 160, client_area.y + 10, Color(150, 163, 188, 255), COLOR_TRANSPARENT,
                    "Services: %u Active", static_cast<unsigned int>(svc_count));
    }

    // 2. Table Column Header (y: 38)
    bool compact = (client_area.width < 620);
    int32_t col_name = 12;
    int32_t col_display = compact ? 100 : 120;
    int32_t col_status = compact ? (client_area.width - 200) : 340;
    int32_t col_startup = compact ? (client_area.width - 140) : 420;
    int32_t col_critical = compact ? (client_area.width - 75) : 525;

    int32_t col_y = client_area.y + 38;
    gfx_fill_rect(client_area.x + 4, col_y, client_area.width - 8, 22, Color(24, 32, 52, 255));
    gfx_draw_rect(client_area.x + 4, col_y, client_area.width - 8, 22, Color(48, 62, 90, 255));

    font_draw_string(client_area.x + col_name, col_y + 3, "Name", Color(240, 163, 94, 255));
    font_draw_string(client_area.x + col_display, col_y + 3, compact ? "Display" : "Display Name", Color(240, 163, 94, 255));
    font_draw_string(client_area.x + col_status, col_y + 3, "Status", Color(240, 163, 94, 255));
    font_draw_string(client_area.x + col_startup, col_y + 3, compact ? "Startup" : "Startup Type", Color(240, 163, 94, 255));
    if (!compact) {
        font_draw_string(client_area.x + col_critical, col_y + 3, "Critical", Color(240, 163, 94, 255));
    }

    // 3. Service Rows (y: 62)
    int32_t row_y = col_y + 24;
    for (size_t i = 0; i < svc_count; ++i) {
        ServiceInfo info;
        if (!service_get_info(i, &info)) continue;

        bool selected = (static_cast<int32_t>(i) == m_selected_index);
        Color row_bg = selected ? Color(50, 110, 120, 180) : ((i % 2 == 0) ? Color(20, 28, 46, 200) : Color(15, 22, 37, 200));

        gfx_fill_rect(client_area.x + 4, row_y, client_area.width - 8, 20, row_bg);

        // Name
        font_draw_string(client_area.x + col_name, row_y + 2, info.name, selected ? COLOR_WHITE : Color(204, 214, 229, 255));

        // Display Name (clipped to the column boundary on compact layouts)
        Rect disp_rect(client_area.x + col_display, row_y + 2,
                       (client_area.x + col_status - 4) - (client_area.x + col_display),
                       FONT_CHAR_HEIGHT);
        font_draw_string_bounded(disp_rect, client_area.x + col_display, row_y + 2,
                                 info.display_name, selected ? COLOR_WHITE : Color(242, 245, 250, 255));

        // Status
        const char* status_str = "Stopped";
        Color status_col = Color(216, 102, 98, 255);
        if (info.status == SERVICE_RUNNING) {
            status_str = "Running";
            status_col = Color(108, 184, 142, 255);
        } else if (info.status == SERVICE_STARTING) {
            status_str = "Starting";
            status_col = Color(232, 178, 88, 255);
        }
        font_draw_string(client_area.x + col_status, row_y + 2, status_str, status_col);

        // Startup Type
        const char* startup_str = "Disabled";
        Color startup_col = Color(150, 163, 188, 255);
        if (info.startup_type == SERVICE_STARTUP_AUTOMATIC) {
            startup_str = "Automatic";
            startup_col = Color(240, 163, 94, 255);
        } else if (info.startup_type == SERVICE_STARTUP_MANUAL) {
            startup_str = "Manual";
            startup_col = Color(232, 178, 88, 255);
        }
        font_draw_string(client_area.x + col_startup, row_y + 2, compact ? (startup_str[0] == 'A' ? "Auto" : "Off") : startup_str, startup_col);

        // Critical flag (compact mode shows an asterisk marker next to the name)
        if (!compact) {
            if (info.is_critical) {
                font_draw_string(client_area.x + col_critical, row_y + 2, "Yes (Core)", Color(232, 178, 88, 255));
            } else {
                font_draw_string(client_area.x + col_critical, row_y + 2, "No", Color(150, 163, 188, 255));
            }
        } else if (info.is_critical) {
            font_draw_string(client_area.x + col_critical, row_y + 2, "*", Color(232, 178, 88, 255));
        }

        row_y += 22;
        if (row_y > client_area.y + client_area.height - 110) break;
    }

    // 4. Details & Status Footer Panel
    int32_t panel_y = client_area.y + client_area.height - 100;
    gfx_fill_rect(client_area.x + 4, panel_y, client_area.width - 8, 96, Color(18, 25, 42, 240));
    gfx_draw_rect(client_area.x + 4, panel_y, client_area.width - 8, 96, Color(48, 62, 90, 255));

    if (m_selected_index >= 0 && static_cast<size_t>(m_selected_index) < svc_count) {
        ServiceInfo info;
        if (service_get_info(static_cast<size_t>(m_selected_index), &info)) {
            font_printf(client_area.x + 12, panel_y + 6, Color(240, 163, 94, 255), COLOR_TRANSPARENT,
                        "Service: %s (%s)", info.display_name, info.name);

            if (info.is_critical) {
                font_draw_string(client_area.x + 12, panel_y + 24,
                                 "[SYSTEM CRITICAL: Managed by core system; cannot be cancelled or disabled.]",
                                 Color(232, 178, 88, 255));
            } else {
                font_printf(client_area.x + 12, panel_y + 24, Color(150, 163, 188, 255), COLOR_TRANSPARENT,
                            "Background Task PID: %u | Autostart: %s",
                            info.task_id, (info.startup_type == SERVICE_STARTUP_AUTOMATIC) ? "Enabled" : "Disabled");
            }

            font_printf(client_area.x + 12, panel_y + 44, Color(226, 232, 242, 255), COLOR_TRANSPARENT,
                        "Description: %s", info.description);
        }
    }

    // Status Message / Alert at bottom of details panel
    gfx_fill_rect(client_area.x + 8, panel_y + 68, client_area.width - 16, 22, Color(10, 16, 30, 255));
    font_draw_string(client_area.x + 16, panel_y + 72, m_status_message, m_status_color);
}
