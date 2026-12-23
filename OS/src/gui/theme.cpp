#include "gui/theme.h"
#include "drivers/serial.h"

namespace {

// Palette layout (all fields, in order):
// name
// wallpaper_top, wallpaper_bottom, wallpaper_grid, wallpaper_watermark_main, wallpaper_watermark_sub
// taskbar_top, taskbar_bottom, taskbar_highlight, taskbar_text, taskbar_clock,
// start_btn_bg, start_btn_active, start_btn_border, tab_active, tab_inactive, tab_border
// titlebar_active_top, titlebar_active_bottom, titlebar_inactive_top, titlebar_inactive_bottom,
// titlebar_text_active, titlebar_text_inactive, window_border_active, window_border_inactive,
// window_border_inner, panel_bg, panel_text, shadow_color
// accent, close_btn, min_btn, max_btn
// panel_raised, panel_border, text_muted, menu_bg, menu_border, desktop_text, desktop_text_shadow
// wallpaper_sun_top, wallpaper_sun_bottom, wallpaper_glow,
// wallpaper_ridge_far, wallpaper_ridge_mid, wallpaper_ridge_near, wallpaper_star

static const Theme g_themes[THEME_COUNT] = {
    // 0: Oxygen Cyan (default signature Dusk palette)
    {
        "Oxygen Cyan",
        Color(11, 16, 34, 255),          // wallpaper_top
        Color(44, 40, 66, 255),          // wallpaper_bottom
        Color(255, 255, 255, 5),         // wallpaper_grid
        Color(238, 242, 250, 235),       // wallpaper_watermark_main
        Color(160, 172, 196, 220),       // wallpaper_watermark_sub
        Color(14, 19, 33, 250),          // taskbar_top
        Color(10, 14, 25, 252),          // taskbar_bottom
        Color(255, 255, 255, 18),        // taskbar_highlight
        Color(206, 215, 231, 255),       // taskbar_text
        Color(238, 243, 251, 255),       // taskbar_clock
        Color(27, 36, 57, 255),          // start_btn_bg
        Color(39, 52, 80, 255),          // start_btn_active
        Color(62, 78, 108, 255),         // start_btn_border
        Color(33, 45, 70, 255),          // tab_active
        Color(20, 27, 43, 160),          // tab_inactive
        Color(48, 62, 90, 255),          // tab_border
        Color(40, 52, 80, 255),          // titlebar_active_top
        Color(29, 39, 62, 255),          // titlebar_active_bottom
        Color(25, 32, 50, 255),          // titlebar_inactive_top
        Color(20, 26, 41, 255),          // titlebar_inactive_bottom
        Color(236, 241, 249, 255),       // titlebar_text_active
        Color(131, 145, 170, 255),       // titlebar_text_inactive
        Color(203, 140, 88, 255),        // window_border_active
        Color(42, 53, 77, 255),          // window_border_inactive
        Color(12, 17, 30, 255),          // window_border_inner
        Color(15, 21, 35, 255),          // panel_bg
        Color(233, 238, 247, 255),       // panel_text
        Color(0, 0, 0, 90),              // shadow_color
        Color(240, 163, 94, 255),        // accent
        Color(214, 96, 86, 255),         // close_btn
        Color(58, 76, 108, 255),         // min_btn
        Color(58, 76, 108, 255),         // max_btn
        Color(24, 32, 52, 255),          // panel_raised
        Color(50, 64, 92, 255),          // panel_border
        Color(150, 163, 188, 255),       // text_muted
        Color(18, 25, 42, 250),          // menu_bg
        Color(54, 68, 96, 255),          // menu_border
        Color(240, 244, 251, 255),       // desktop_text
        Color(5, 8, 16, 220),            // desktop_text_shadow
        Color(255, 208, 150, 255),       // wallpaper_sun_top
        Color(230, 132, 86, 255),        // wallpaper_sun_bottom
        Color(246, 171, 109, 255),       // wallpaper_glow
        Color(50, 48, 80, 255),          // wallpaper_ridge_far
        Color(33, 36, 62, 255),          // wallpaper_ridge_mid
        Color(19, 23, 42, 255),          // wallpaper_ridge_near
        Color(210, 222, 245, 255)        // wallpaper_star
    },
    // 1: Midnight Dark
    {
        "Midnight Dark",
        Color(8, 10, 16, 255),           // wallpaper_top
        Color(24, 28, 42, 255),          // wallpaper_bottom
        Color(255, 255, 255, 4),         // wallpaper_grid
        Color(226, 232, 244, 230),       // wallpaper_watermark_main
        Color(140, 150, 172, 200),       // wallpaper_watermark_sub
        Color(10, 12, 18, 250),          // taskbar_top
        Color(7, 9, 14, 252),            // taskbar_bottom
        Color(255, 255, 255, 16),        // taskbar_highlight
        Color(190, 198, 214, 255),       // taskbar_text
        Color(232, 236, 246, 255),       // taskbar_clock
        Color(24, 28, 40, 255),          // start_btn_bg
        Color(38, 44, 62, 255),          // start_btn_active
        Color(60, 68, 92, 255),          // start_btn_border
        Color(36, 42, 60, 255),          // tab_active
        Color(18, 21, 30, 170),          // tab_inactive
        Color(50, 58, 80, 255),          // tab_border
        Color(38, 42, 58, 255),          // titlebar_active_top
        Color(26, 30, 44, 255),          // titlebar_active_bottom
        Color(22, 25, 36, 255),          // titlebar_inactive_top
        Color(16, 18, 27, 255),          // titlebar_inactive_bottom
        Color(235, 239, 248, 255),       // titlebar_text_active
        Color(120, 128, 146, 255),       // titlebar_text_inactive
        Color(128, 146, 190, 255),       // window_border_active
        Color(34, 38, 54, 255),          // window_border_inactive
        Color(9, 11, 17, 255),           // window_border_inner
        Color(12, 14, 21, 255),          // panel_bg
        Color(228, 232, 242, 255),       // panel_text
        Color(0, 0, 0, 110),             // shadow_color
        Color(154, 178, 222, 255),       // accent
        Color(210, 86, 86, 255),         // close_btn
        Color(58, 68, 94, 255),          // min_btn
        Color(58, 68, 94, 255),          // max_btn
        Color(22, 26, 38, 255),          // panel_raised
        Color(46, 54, 74, 255),          // panel_border
        Color(140, 150, 170, 255),       // text_muted
        Color(14, 17, 26, 250),          // menu_bg
        Color(48, 56, 78, 255),          // menu_border
        Color(235, 239, 248, 255),       // desktop_text
        Color(3, 5, 10, 220),            // desktop_text_shadow
        Color(238, 244, 255, 255),       // wallpaper_sun_top
        Color(168, 186, 224, 255),       // wallpaper_sun_bottom
        Color(176, 198, 236, 255),       // wallpaper_glow
        Color(32, 38, 58, 255),          // wallpaper_ridge_far
        Color(22, 27, 43, 255),          // wallpaper_ridge_mid
        Color(12, 15, 25, 255),          // wallpaper_ridge_near
        Color(220, 230, 250, 255)        // wallpaper_star
    },
    // 2: Matrix Emerald
    {
        "Matrix Emerald",
        Color(6, 14, 12, 255),           // wallpaper_top
        Color(22, 44, 34, 255),          // wallpaper_bottom
        Color(180, 255, 210, 5),         // wallpaper_grid
        Color(222, 244, 228, 230),       // wallpaper_watermark_main
        Color(142, 178, 154, 210),       // wallpaper_watermark_sub
        Color(8, 18, 14, 250),           // taskbar_top
        Color(5, 12, 9, 252),            // taskbar_bottom
        Color(180, 255, 210, 18),        // taskbar_highlight
        Color(190, 221, 199, 255),       // taskbar_text
        Color(226, 246, 232, 255),       // taskbar_clock
        Color(18, 42, 30, 255),          // start_btn_bg
        Color(28, 64, 46, 255),          // start_btn_active
        Color(50, 98, 72, 255),          // start_btn_border
        Color(26, 58, 42, 255),          // tab_active
        Color(12, 30, 21, 170),          // tab_inactive
        Color(40, 78, 58, 255),          // tab_border
        Color(30, 66, 48, 255),          // titlebar_active_top
        Color(20, 46, 34, 255),          // titlebar_active_bottom
        Color(15, 32, 24, 255),          // titlebar_inactive_top
        Color(11, 24, 18, 255),          // titlebar_inactive_bottom
        Color(228, 248, 234, 255),       // titlebar_text_active
        Color(108, 146, 120, 255),       // titlebar_text_inactive
        Color(110, 178, 132, 255),       // window_border_active
        Color(28, 52, 40, 255),          // window_border_inactive
        Color(6, 15, 11, 255),           // window_border_inner
        Color(9, 21, 15, 255),           // panel_bg
        Color(220, 245, 228, 255),       // panel_text
        Color(0, 0, 0, 100),             // shadow_color
        Color(126, 214, 158, 255),       // accent
        Color(214, 92, 86, 255),         // close_btn
        Color(42, 86, 64, 255),          // min_btn
        Color(42, 86, 64, 255),          // max_btn
        Color(17, 38, 27, 255),          // panel_raised
        Color(40, 74, 56, 255),          // panel_border
        Color(140, 177, 154, 255),       // text_muted
        Color(11, 26, 18, 250),          // menu_bg
        Color(42, 78, 58, 255),          // menu_border
        Color(226, 248, 234, 255),       // desktop_text
        Color(2, 8, 5, 220),             // desktop_text_shadow
        Color(206, 246, 210, 255),       // wallpaper_sun_top
        Color(92, 168, 116, 255),        // wallpaper_sun_bottom
        Color(120, 196, 140, 255),       // wallpaper_glow
        Color(28, 60, 44, 255),          // wallpaper_ridge_far
        Color(18, 42, 31, 255),          // wallpaper_ridge_mid
        Color(9, 22, 16, 255),           // wallpaper_ridge_near
        Color(200, 240, 212, 255)        // wallpaper_star
    },
    // 3: Royal Purple
    {
        "Royal Purple",
        Color(18, 12, 32, 255),          // wallpaper_top
        Color(56, 36, 72, 255),          // wallpaper_bottom
        Color(255, 255, 255, 5),         // wallpaper_grid
        Color(240, 232, 250, 232),       // wallpaper_watermark_main
        Color(182, 168, 206, 210),       // wallpaper_watermark_sub
        Color(18, 12, 30, 250),          // taskbar_top
        Color(12, 8, 20, 252),           // taskbar_bottom
        Color(255, 255, 255, 16),        // taskbar_highlight
        Color(208, 194, 226, 255),       // taskbar_text
        Color(242, 233, 252, 255),       // taskbar_clock
        Color(44, 30, 66, 255),          // start_btn_bg
        Color(66, 44, 94, 255),          // start_btn_active
        Color(90, 68, 120, 255),         // start_btn_border
        Color(56, 38, 80, 255),          // tab_active
        Color(30, 20, 46, 170),          // tab_inactive
        Color(74, 56, 100, 255),         // tab_border
        Color(64, 44, 92, 255),          // titlebar_active_top
        Color(45, 30, 66, 255),          // titlebar_active_bottom
        Color(34, 24, 50, 255),          // titlebar_inactive_top
        Color(26, 18, 38, 255),          // titlebar_inactive_bottom
        Color(245, 238, 252, 255),       // titlebar_text_active
        Color(145, 128, 172, 255),       // titlebar_text_inactive
        Color(196, 152, 224, 255),       // window_border_active
        Color(58, 44, 80, 255),          // window_border_inactive
        Color(15, 10, 24, 255),          // window_border_inner
        Color(20, 14, 32, 255),          // panel_bg
        Color(240, 233, 250, 255),       // panel_text
        Color(0, 0, 0, 95),              // shadow_color
        Color(214, 166, 240, 255),       // accent
        Color(214, 92, 96, 255),         // close_btn
        Color(74, 56, 102, 255),         // min_btn
        Color(74, 56, 102, 255),         // max_btn
        Color(32, 22, 48, 255),          // panel_raised
        Color(74, 58, 102, 255),         // panel_border
        Color(166, 152, 190, 255),       // text_muted
        Color(24, 16, 38, 250),          // menu_bg
        Color(76, 58, 104, 255),         // menu_border
        Color(244, 236, 252, 255),       // desktop_text
        Color(8, 4, 14, 220),            // desktop_text_shadow
        Color(255, 206, 196, 255),       // wallpaper_sun_top
        Color(214, 126, 150, 255),       // wallpaper_sun_bottom
        Color(232, 150, 178, 255),       // wallpaper_glow
        Color(66, 46, 90, 255),          // wallpaper_ridge_far
        Color(46, 32, 66, 255),          // wallpaper_ridge_mid
        Color(26, 18, 42, 255),          // wallpaper_ridge_near
        Color(232, 220, 246, 255)        // wallpaper_star
    },
    // 4: Solar Light
    {
        "Solar Light",
        Color(196, 216, 236, 255),       // wallpaper_top
        Color(248, 236, 220, 255),       // wallpaper_bottom
        Color(15, 23, 42, 8),            // wallpaper_grid
        Color(31, 42, 62, 235),          // wallpaper_watermark_main
        Color(88, 102, 126, 220),        // wallpaper_watermark_sub
        Color(250, 250, 252, 250),       // taskbar_top
        Color(232, 236, 242, 252),       // taskbar_bottom
        Color(255, 255, 255, 200),       // taskbar_highlight
        Color(54, 66, 88, 255),          // taskbar_text
        Color(30, 40, 58, 255),          // taskbar_clock
        Color(232, 238, 246, 255),       // start_btn_bg
        Color(214, 226, 240, 255),       // start_btn_active
        Color(178, 192, 212, 255),       // start_btn_border
        Color(230, 237, 247, 255),       // tab_active
        Color(245, 247, 250, 160),       // tab_inactive
        Color(196, 206, 220, 255),       // tab_border
        Color(249, 250, 252, 255),       // titlebar_active_top
        Color(233, 238, 245, 255),       // titlebar_active_bottom
        Color(240, 243, 247, 255),       // titlebar_inactive_top
        Color(228, 233, 240, 255),       // titlebar_inactive_bottom
        Color(30, 40, 58, 255),          // titlebar_text_active
        Color(122, 134, 154, 255),       // titlebar_text_inactive
        Color(204, 146, 110, 255),       // window_border_active
        Color(190, 200, 214, 255),       // window_border_inactive
        Color(236, 240, 246, 255),       // window_border_inner
        Color(250, 251, 253, 255),       // panel_bg
        Color(28, 38, 56, 255),          // panel_text
        Color(20, 30, 50, 45),           // shadow_color
        Color(198, 112, 70, 255),        // accent
        Color(206, 86, 80, 255),         // close_btn
        Color(90, 106, 132, 255),        // min_btn
        Color(90, 106, 132, 255),        // max_btn
        Color(238, 242, 247, 255),       // panel_raised
        Color(200, 210, 224, 255),       // panel_border
        Color(96, 110, 132, 255),        // text_muted
        Color(250, 251, 253, 252),       // menu_bg
        Color(196, 206, 220, 255),       // menu_border
        Color(26, 36, 54, 255),          // desktop_text
        Color(255, 255, 255, 170),       // desktop_text_shadow
        Color(255, 236, 190, 255),       // wallpaper_sun_top
        Color(246, 178, 110, 255),       // wallpaper_sun_bottom
        Color(255, 220, 160, 255),       // wallpaper_glow
        Color(176, 192, 212, 255),       // wallpaper_ridge_far
        Color(132, 152, 178, 255),       // wallpaper_ridge_mid
        Color(96, 118, 148, 255),        // wallpaper_ridge_near
        Color(255, 255, 255, 255)        // wallpaper_star
    }
};

static ThemeType g_current_theme = THEME_OXYGEN_CYAN;

static bool str_case_eq(const char* s1, const char* s2) {
    if (!s1 || !s2) return false;
    while (*s1 && *s2) {
        char c1 = *s1;
        char c2 = *s2;
        if (c1 >= 'A' && c1 <= 'Z') c1 += ('a' - 'A');
        if (c2 >= 'A' && c2 <= 'Z') c2 += ('a' - 'A');
        if (c1 != c2) return false;
        s1++;
        s2++;
    }
    return *s1 == *s2;
}

} // anonymous namespace

extern "C" {

void theme_init(void) {
    g_current_theme = THEME_OXYGEN_CYAN;
    serial_printf("[THEME] Dynamic theme engine initialized with %u themes\n", (uint32_t)THEME_COUNT);
}

const Theme* theme_get_current(void) {
    return &g_themes[g_current_theme];
}

ThemeType theme_get_current_type(void) {
    return g_current_theme;
}

bool theme_set_current(ThemeType type) {
    if (type >= THEME_COUNT) return false;
    g_current_theme = type;
    serial_printf("[THEME] Switched theme to: %s\n", g_themes[g_current_theme].name);
    return true;
}

bool theme_set_by_name(const char* name) {
    if (!name) return false;
    for (size_t i = 0; i < THEME_COUNT; ++i) {
        if (str_case_eq(name, g_themes[i].name) ||
            (str_case_eq(name, "dark") && i == THEME_MIDNIGHT_DARK) ||
            (str_case_eq(name, "matrix") && i == THEME_MATRIX_EMERALD) ||
            (str_case_eq(name, "purple") && i == THEME_ROYAL_PURPLE) ||
            (str_case_eq(name, "light") && i == THEME_SOLAR_LIGHT) ||
            (str_case_eq(name, "oxygen") && i == THEME_OXYGEN_CYAN) ||
            (str_case_eq(name, "cyan") && i == THEME_OXYGEN_CYAN)) {
            g_current_theme = static_cast<ThemeType>(i);
            serial_printf("[THEME] Switched theme to: %s\n", g_themes[g_current_theme].name);
            return true;
        }
    }
    return false;
}

void theme_cycle_next(void) {
    g_current_theme = static_cast<ThemeType>((g_current_theme + 1) % THEME_COUNT);
    serial_printf("[THEME] Cycled theme to: %s\n", g_themes[g_current_theme].name);
}

size_t theme_get_count(void) {
    return THEME_COUNT;
}

const Theme* theme_get_by_index(size_t index) {
    if (index >= THEME_COUNT) return nullptr;
    return &g_themes[index];
}

} // extern "C"
