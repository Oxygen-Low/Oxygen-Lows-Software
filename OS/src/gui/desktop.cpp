#include "gui/desktop.h"
#include "gui/font.h"
#include "gui/cursor.h"
#include "gui/window.h"
#include "gui/theme.h"
#include "arch/x86_64/io.h"
#include "arch/x86_64/pit.h"
#include "mm/pmm.h"
#include "mm/heap.h"
#include "drivers/mouse.h"
#include "drivers/keyboard.h"
#include "drivers/serial.h"
#include "apps/services_app.h"
#include "apps/installer_app.h"
#include "apps/terminal_app.h"
#include "apps/sysinfo_app.h"
#include "apps/calculator_app.h"
#include "apps/notepad_app.h"
#include "apps/explorer_app.h"
#include "apps/taskmgr_app.h"
#include "apps/paint_app.h"

// -----------------------------------------------------------------------------
// Layout constants (shared by rendering and hit-testing)
// -----------------------------------------------------------------------------
#define DESKTOP_ICON_COUNT      8
#define ICON_TILE_SIZE          44
#define TASKBAR_START_X         6
#define TASKBAR_TAB_W           124
#define TASKBAR_TAB_H           24
#define TASKBAR_TAB_GAP         4
#define TASKBAR_TRAY_W          168
#define START_MENU_X            6
#define START_MENU_W            236
#define START_MENU_H            344
#define START_MENU_PAD_TOP      8
#define START_MENU_HEADER_H     58
#define START_MENU_ROW_H        26
#define START_MENU_SEP_H        10
#define CONTEXT_MENU_W          210
#define CONTEXT_MENU_H          184
#define CONTEXT_MENU_PAD        8
#define CONTEXT_MENU_ROW_H      26
#define CONTEXT_MENU_SEP_H      12

struct DesktopIcon {
    const char* label;
    int32_t     icon_kind;
    int32_t     x;
    int32_t     y;
    int32_t     w;
    int32_t     h;
};

static DesktopIcon g_desktop_icons[DESKTOP_ICON_COUNT] = {
    { "Terminal",   0, 16,  14, 88, 74 },
    { "SysInfo",    1, 16,  88, 88, 74 },
    { "Calculator", 2, 16, 162, 88, 74 },
    { "Notepad",    3, 16, 236, 88, 74 },
    { "Explorer",   4, 16, 310, 88, 74 },
    { "Task Mgr",   5, 16, 384, 88, 74 },
    { "Paint",      6, 16, 458, 88, 74 },
    { "Setup / OS", 7, 16, 532, 88, 74 }
};

// Desaturated jewel tones for icon tiles.
static const Color g_icon_tiles[10] = {
    Color(38, 50, 79, 255),   // Terminal
    Color(43, 107, 120, 255), // SysInfo
    Color(58, 123, 94, 255),  // Calculator
    Color(138, 108, 71, 255), // Notepad
    Color(169, 118, 66, 255), // Explorer
    Color(108, 90, 148, 255), // TaskMgr
    Color(158, 84, 104, 255), // Paint
    Color(76, 117, 144, 255), // Setup
    Color(72, 110, 140, 255), // Services
    Color(140, 74, 72, 255)   // Power / Reboot
};

static bool       g_start_menu_open = false;
static bool       g_context_menu_open = false;
static int32_t    g_context_menu_x = 0;
static int32_t    g_context_menu_y = 0;
static int32_t    g_selected_icon_idx = -1;

static SystemTime g_system_time = {0, 0, 0};
static uint64_t   g_last_time_update_ms = 0;
static bool       g_desktop_dirty = true;

void desktop_mark_dirty(void) {
    g_desktop_dirty = true;
}

bool desktop_is_dirty(void) {
    return g_desktop_dirty;
}

// -----------------------------------------------------------------------------
// Small color utilities
// -----------------------------------------------------------------------------
static Color lighten_color(Color c, int32_t amount) {
    int32_t r = c.r + amount; if (r > 255) r = 255;
    int32_t g = c.g + amount; if (g > 255) g = 255;
    int32_t b = c.b + amount; if (b > 255) b = 255;
    return Color(static_cast<uint8_t>(r), static_cast<uint8_t>(g), static_cast<uint8_t>(b), c.a);
}

static Color with_alpha(Color c, uint8_t a) {
    return Color(c.r, c.g, c.b, a);
}

// -----------------------------------------------------------------------------
// Rounded shadow helper
// -----------------------------------------------------------------------------
static void draw_soft_shadow(int32_t x, int32_t y, int32_t w, int32_t h, int32_t r, uint8_t strength) {
    for (int32_t layer = 5; layer >= 1; --layer) {
        int32_t grow = layer;
        int32_t shift = layer * 2;
        uint8_t a = static_cast<uint8_t>(strength / 2 + strength / 3);
        gfx_fill_rounded_rect(x - grow, y - grow + shift, w + grow * 2, h + grow * 2, r + grow,
                              Color(0, 0, 0, a));
    }
}

// -----------------------------------------------------------------------------
// Pictogram renderer shared by desktop icons, start menu, context menu
// kind: 0 Terminal, 1 SysInfo, 2 Calculator, 3 Notepad, 4 Explorer, 5 TaskMgr,
//       6 Paint, 7 Setup, 8 Services, 9 Theme, 10 Power
// s is the half-size of the glyph in pixels (11 for desktop tiles, 6 for menus).
// -----------------------------------------------------------------------------
static void draw_pictogram(int32_t kind, int32_t cx, int32_t cy, int32_t s,
                           Color fg, Color accent, Color cutout) {
    if (s < 3) s = 3;
    auto X = [&](int32_t v) { return cx + (v * s) / 11; };
    auto Y = [&](int32_t v) { return cy + (v * s) / 11; };
    auto T = [&]() {
        int32_t t = (s * 2) / 11;
        return t < 1 ? 1 : t;
    };
    auto thick_line = [&](int32_t x0, int32_t y0, int32_t x1, int32_t y1, Color c, int32_t t) {
        for (int32_t i = 0; i < t; ++i) {
            for (int32_t j = 0; j < t; ++j) {
                gfx_draw_line(x0 + i, y0 + j, x1 + i, y1 + j, c);
            }
        }
    };

    int32_t t = T();
    switch (kind) {
        case 0: { // Terminal prompt
            thick_line(X(-8), Y(-7), X(-1), Y(0), fg, t);
            thick_line(X(-1), Y(0), X(-8), Y(7), fg, t);
            gfx_fill_rect(X(0), Y(5), X(9) - X(0) + 1, t, accent);
            break;
        }
        case 1: { // Information disc + i
            gfx_draw_circle(cx, cy, s, fg);
            if (t > 1) gfx_draw_circle(cx, cy, s - 1, fg);
            int32_t d = t;
            gfx_fill_rect(cx - d / 2, Y(-5), d, d, fg);
            gfx_fill_rect(cx - d / 2, Y(-1), d, Y(6) - Y(-1), fg);
            break;
        }
        case 2: { // Calculator
            int32_t x0 = X(-8), x1 = X(8);
            int32_t y0 = Y(-9), y1 = Y(9);
            gfx_draw_rounded_rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, 3, fg);
            gfx_fill_rect(x0 + 3, y0 + 3, x1 - x0 - 6, (y1 - y0) / 4, fg);
            int32_t kx[2] = {X(-4), X(2)};
            int32_t ky[2] = {Y(1), Y(5)};
            for (int32_t r = 0; r < 2; ++r) {
                for (int32_t c2 = 0; c2 < 2; ++c2) {
                    gfx_fill_rect(kx[c2], ky[r], t, t, fg);
                }
            }
            break;
        }
        case 3: { // Notepad
            int32_t x0 = X(-7), x1 = X(7);
            int32_t y0 = Y(-8), y1 = Y(9);
            gfx_draw_rounded_rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, 2, fg);
            gfx_fill_rect(x0 + 3, Y(-3), x1 - x0 - 6, 1, fg);
            gfx_fill_rect(x0 + 3, Y(0), x1 - x0 - 6, 1, fg);
            gfx_fill_rect(x0 + 3, Y(3), x1 - x0 - 9, 1, fg);
            gfx_fill_rect(X(-4), Y(-10), t, Y(-6) - Y(-10), accent);
            gfx_fill_rect(X(3), Y(-10), t, Y(-6) - Y(-10), accent);
            break;
        }
        case 4: { // Folder
            gfx_fill_rect(X(-9), Y(-7), X(0) - X(-9), Y(-4) - Y(-7) + 1, fg);
            gfx_fill_rounded_rect(X(-9), Y(-4), X(9) - X(-9) + 1, Y(7) - Y(-4) + 1, 2, fg);
            gfx_fill_rect(X(-5), Y(1), X(5) - X(-5), t, cutout);
            break;
        }
        case 5: { // Task manager bar chart
            gfx_fill_rect(X(-9), Y(8), X(9) - X(-9) + 1, 1, with_alpha(fg, 120));
            gfx_fill_rect(X(-8), Y(3), t + 1, Y(8) - Y(3), fg);
            gfx_fill_rect(X(-3), Y(-1), t + 1, Y(8) - Y(-1), fg);
            gfx_fill_rect(X(2), Y(-6), t + 1, Y(8) - Y(-6), accent);
            gfx_fill_rect(X(7), Y(1), t + 1, Y(8) - Y(1), fg);
            break;
        }
        case 6: { // Paint palette
            gfx_fill_circle(cx, cy, s, fg);
            int32_t rr = (s * 2) / 11;
            if (rr < 2) rr = 2;
            gfx_fill_circle(X(-4), Y(-3), rr, cutout);
            gfx_fill_circle(X(1), Y(-5), rr, cutout);
            gfx_fill_circle(X(4), Y(0), rr, cutout);
            gfx_fill_circle(X(-2), Y(4), rr, cutout);
            break;
        }
        case 7: { // Gear / setup disc
            int32_t rr = (s * 8) / 11;
            gfx_draw_circle(cx, cy, rr, fg);
            if (t > 1) gfx_draw_circle(cx, cy, rr - 1, fg);
            gfx_fill_circle(cx, cy, (s * 3) / 11, accent);
            gfx_fill_rect(cx - t / 2, Y(-11), t, Y(-8) - Y(-11) + 1, fg);
            gfx_fill_rect(cx - t / 2, Y(8), t, Y(11) - Y(8) + 1, fg);
            gfx_fill_rect(X(-11), cy - t / 2, X(-8) - X(-11) + 1, t, fg);
            gfx_fill_rect(X(8), cy - t / 2, X(11) - X(8) + 1, t, fg);
            break;
        }
        case 8: { // Services (stacked modules)
            int32_t x0 = X(-9), x1 = X(9);
            int32_t w = x1 - x0 + 1;
            gfx_draw_rounded_rect(x0, Y(-8), w, Y(-2) - Y(-8) + 1, 2, fg);
            gfx_draw_rounded_rect(x0, Y(2), w, Y(8) - Y(2) + 1, 2, fg);
            gfx_fill_circle(X(5), Y(-5), 1, accent);
            gfx_fill_circle(X(5), Y(5), 1, accent);
            gfx_fill_rect(x0 + 3, Y(-5), X(1) - x0 - 3, t, with_alpha(fg, 170));
            gfx_fill_rect(x0 + 3, Y(5), X(1) - x0 - 3, t, with_alpha(fg, 170));
            break;
        }
        case 9: { // Contrast / theme
            gfx_fill_circle(cx, cy, s, fg);
            gfx_fill_rect(cx, cy - s, s + 1, 2 * s + 1, cutout);
            gfx_draw_circle(cx, cy, s, fg);
            break;
        }
        case 10: { // Power
            int32_t rr = (s * 8) / 11;
            gfx_draw_circle(cx, cy, rr, fg);
            if (t > 1) gfx_draw_circle(cx, cy, rr - 1, fg);
            gfx_fill_rect(cx - s, cy - rr - 2, 2 * s + 1, 4, cutout);
            gfx_fill_rect(cx - t / 2, Y(-11), t, Y(-1) - Y(-11), accent);
            break;
        }
        default:
            break;
    }
}

// -----------------------------------------------------------------------------
// Wallpaper scene
// -----------------------------------------------------------------------------
struct CurvePoint {
    int32_t x; // 0..1000 across the screen
    int32_t y; // 0..1000 down the screen
};

static const CurvePoint g_ridge_far[] = {
    {0, 700}, {110, 648}, {230, 684}, {350, 612}, {470, 664},
    {610, 618}, {730, 668}, {860, 610}, {1000, 652}
};
static const CurvePoint g_ridge_mid[] = {
    {0, 770}, {130, 710}, {260, 754}, {390, 686}, {520, 738},
    {660, 700}, {790, 748}, {900, 700}, {1000, 734}
};
static const CurvePoint g_ridge_near[] = {
    {0, 842}, {160, 786}, {300, 826}, {450, 772}, {600, 814},
    {740, 778}, {880, 820}, {1000, 794}
};

static int32_t ridge_y_at(int32_t x, int32_t screen_w, int32_t screen_h,
                          const CurvePoint* pts, size_t count) {
    int32_t tx = (screen_w > 1) ? (x * 1000) / (screen_w - 1) : 0;
    if (tx < 0) tx = 0;
    if (tx > 1000) tx = 1000;

    size_t i = 0;
    while (i + 2 < count && tx > pts[i + 1].x) {
        i++;
    }
    int32_t x0 = pts[i].x;
    int32_t x1 = pts[i + 1].x;
    int32_t y0 = pts[i].y;
    int32_t y1 = pts[i + 1].y;

    int32_t t = (x1 > x0) ? ((tx - x0) * 1024 / (x1 - x0)) : 1024;
    if (t < 0) t = 0;
    if (t > 1024) t = 1024;
    // Smoothstep: t' = t^2 * (3 - 2t) in 0..1024 fixed point
    int32_t a = (t * t) / 1024;
    int32_t s = (a * (3072 - 2 * t)) / 1024;

    int32_t y_norm = y0 + ((y1 - y0) * s) / 1024;
    int32_t y_px = (y_norm * screen_h) / 1000;
    if (y_px < 0) y_px = 0;
    if (y_px > screen_h) y_px = screen_h;
    return y_px;
}

static void render_ridge_layer(int32_t screen_w, int32_t screen_h,
                               const CurvePoint* pts, size_t count,
                               Color color, int32_t highlight_amount) {
    Color highlight = lighten_color(color, highlight_amount);
    for (int32_t x = 0; x < screen_w; ++x) {
        int32_t y = ridge_y_at(x, screen_w, screen_h, pts, count);
        if (y >= screen_h) continue;
        gfx_fill_rect(x, y, 1, screen_h - y, color);
        gfx_put_pixel(x, y, highlight);
    }
}

static void render_wallpaper(int32_t screen_w, int32_t screen_h) {
    const Theme* theme = theme_get_current();

    // 1. Sky gradient
    gfx_draw_gradient_v(0, 0, screen_w, screen_h, theme->wallpaper_top, theme->wallpaper_bottom);

    // 2. Sparse deterministic star field
    uint32_t seed = 0x9E3779B9u;
    int32_t star_limit_y = (screen_h * 56) / 100;
    for (int32_t i = 0; i < 78; ++i) {
        seed = seed * 1664525u + 1013904223u;
        int32_t sx = static_cast<int32_t>((seed >> 8) % static_cast<uint32_t>(screen_w));
        seed = seed * 1664525u + 1013904223u;
        int32_t sy = static_cast<int32_t>((seed >> 8) % static_cast<uint32_t>(star_limit_y));
        seed = seed * 1664525u + 1013904223u;
        uint8_t a = static_cast<uint8_t>(35 + ((seed >> 16) % 85));
        if ((i % 13) == 0) {
            gfx_fill_rect(sx, sy, 2, 2, with_alpha(theme->wallpaper_star, a));
        } else {
            gfx_put_pixel(sx, sy, with_alpha(theme->wallpaper_star, a));
        }
    }

    // 3. Sun with soft layered glow placed in the open right side of the desktop
    int32_t sun_x = (screen_w * 87) / 100;
    int32_t sun_y = (screen_h * 42) / 100;
    int32_t sun_r = (screen_h * 12) / 100;
    if (sun_r < 40) sun_r = 40;

    for (int32_t r = sun_r + 150; r > sun_r; r -= 14) {
        gfx_fill_circle(sun_x, sun_y, r, with_alpha(theme->wallpaper_glow, 6));
    }
    gfx_fill_circle_gradient_v(sun_x, sun_y, sun_r, theme->wallpaper_sun_top, theme->wallpaper_sun_bottom);

    // Subtle orbital rings around the sun
    gfx_draw_circle(sun_x, sun_y, sun_r + 22, with_alpha(theme->wallpaper_glow, 34));
    gfx_draw_circle(sun_x, sun_y, sun_r + 50, with_alpha(theme->wallpaper_glow, 16));

    // 4. Layered ridgelines
    render_ridge_layer(screen_w, screen_h, g_ridge_far,
                       sizeof(g_ridge_far) / sizeof(g_ridge_far[0]),
                       theme->wallpaper_ridge_far, 14);
    render_ridge_layer(screen_w, screen_h, g_ridge_mid,
                       sizeof(g_ridge_mid) / sizeof(g_ridge_mid[0]),
                       theme->wallpaper_ridge_mid, 12);
    render_ridge_layer(screen_w, screen_h, g_ridge_near,
                       sizeof(g_ridge_near) / sizeof(g_ridge_near[0]),
                       theme->wallpaper_ridge_near, 10);

    // 5. Quiet brand lockup in the top-right corner
    const char* brand = "Oxygen Low's Software";
    const char* sub   = "x86_64 Desktop Edition";
    int32_t brand_w = font_measure_string_width(brand);
    int32_t sub_w   = font_measure_string_width(sub);
    int32_t bx = screen_w - 24 - brand_w;
    int32_t by = 22;
    int32_t sx = screen_w - 24 - sub_w;

    // Emblem: ring + inner dot
    int32_t ex = bx - 20;
    int32_t ey = by + 8;
    gfx_draw_circle(ex, ey, 7, theme->accent);
    gfx_draw_circle(ex, ey, 6, theme->accent);
    gfx_fill_circle(ex, ey, 2, theme->accent);

    font_draw_string(bx + 1, by + 1, brand, with_alpha(theme->desktop_text_shadow, 120));
    font_draw_string(bx, by, brand, theme->wallpaper_watermark_main);
    font_draw_string(sx, by + 19, sub, theme->wallpaper_watermark_sub);

    // Small accent rule under the brand lockup
    gfx_fill_rect(sx, by + 40, 36, 2, theme->accent);
}

// -----------------------------------------------------------------------------
// Desktop icons
// -----------------------------------------------------------------------------
static void layout_desktop_icons(int32_t screen_w, int32_t screen_h) {
    const int32_t top = 14;
    const int32_t cell_w = 92;
    const int32_t cell_h = 74;
    int32_t work_h = screen_h - DESKTOP_TASKBAR_HEIGHT;
    if (work_h < cell_h) work_h = screen_h;

    int32_t max_rows = (work_h - top - 4) / cell_h;
    if (max_rows < 1) max_rows = 1;
    int32_t max_cols = (screen_w - 16) / cell_w;
    if (max_cols < 1) max_cols = 1;

    for (size_t i = 0; i < DESKTOP_ICON_COUNT; ++i) {
        int32_t idx = static_cast<int32_t>(i);
        int32_t col = idx / max_rows;
        int32_t row = idx % max_rows;
        if (col >= max_cols) {
            // Extreme small-screen fallback: wrap back into available columns.
            col = col % max_cols;
        }
        g_desktop_icons[i].x = 16 + col * cell_w;
        g_desktop_icons[i].y = top + row * cell_h;
    }
}

static void render_desktop_icons(int32_t screen_w, int32_t screen_h) {
    const Theme* theme = theme_get_current();
    layout_desktop_icons(screen_w, screen_h);

    for (size_t i = 0; i < DESKTOP_ICON_COUNT; ++i) {
        const DesktopIcon& icon = g_desktop_icons[i];
        bool is_selected = (static_cast<int32_t>(i) == g_selected_icon_idx);

        if (is_selected) {
            Color plate = with_alpha(theme->accent, 32);
            Color plate_border = with_alpha(theme->accent, 190);
            gfx_fill_rounded_rect(icon.x + 1, icon.y - 2, icon.w - 2, icon.h + 2, 12, plate);
            gfx_draw_rounded_rect(icon.x + 1, icon.y - 2, icon.w - 2, icon.h + 2, 12, plate_border);
        }

        int32_t tile_x = icon.x + (icon.w - ICON_TILE_SIZE) / 2;
        int32_t tile_y = icon.y + 2;
        Color base = g_icon_tiles[icon.icon_kind];

        // Soft tile shadow
        gfx_fill_rounded_rect(tile_x + 1, tile_y + 3, ICON_TILE_SIZE, ICON_TILE_SIZE, 11, Color(0, 0, 0, 55));
        // Gradient tile
        gfx_fill_rounded_gradient_v(tile_x, tile_y, ICON_TILE_SIZE, ICON_TILE_SIZE, 11,
                                    lighten_color(base, 18), base);
        // Subtle rim highlight
        gfx_draw_rounded_rect(tile_x, tile_y, ICON_TILE_SIZE, ICON_TILE_SIZE, 11,
                              lighten_color(with_alpha(base, 255), 42));

        int32_t cx = tile_x + ICON_TILE_SIZE / 2;
        int32_t cy = tile_y + ICON_TILE_SIZE / 2;
        draw_pictogram(icon.icon_kind, cx, cy, 11, Color(244, 247, 252, 255), theme->accent, base);

        // Label
        int32_t lw = font_measure_string_width(icon.label);
        int32_t lx = icon.x + (icon.w - lw) / 2;
        int32_t ly = icon.y + 50;
        font_draw_string(lx + 1, ly + 1, icon.label, theme->desktop_text_shadow);
        font_draw_string(lx, ly, icon.label, theme->desktop_text);
    }
}

// -----------------------------------------------------------------------------
// Context menu geometry & rendering
// -----------------------------------------------------------------------------
static int32_t context_menu_action_at(int32_t mx, int32_t my, int32_t x, int32_t y) {
    UNUSED(mx);
    UNUSED(x);
    if (y < my + CONTEXT_MENU_PAD) return -1;
    int32_t rel = y - (my + CONTEXT_MENU_PAD);
    int32_t first_block = 4 * CONTEXT_MENU_ROW_H;
    if (rel < first_block) {
        return rel / CONTEXT_MENU_ROW_H; // 0..3
    }
    if (rel < first_block + CONTEXT_MENU_SEP_H) {
        return -1;
    }
    int32_t second = rel - (first_block + CONTEXT_MENU_SEP_H);
    int32_t idx = second / CONTEXT_MENU_ROW_H;
    if (idx == 0) return 5;
    if (idx == 1) return 6;
    return -1;
}

static void render_context_menu(void) {
    if (!g_context_menu_open) return;

    const Theme* theme = theme_get_current();
    int32_t mx = g_context_menu_x;
    int32_t my = g_context_menu_y;
    int32_t mw = CONTEXT_MENU_W;
    int32_t mh = CONTEXT_MENU_H;

    draw_soft_shadow(mx, my, mw, mh, 10, 34);
    gfx_fill_rounded_rect(mx, my, mw, mh, 10, theme->menu_bg);
    gfx_draw_rounded_rect(mx, my, mw, mh, 10, theme->menu_border);
    gfx_draw_rounded_rect(mx + 1, my + 1, mw - 2, mh - 2, 9, Color(255, 255, 255, 10));

    struct MenuEntry { int32_t kind; const char* label; };
    static const MenuEntry entries[6] = {
        { 0, "Open Terminal" },
        { 5, "Task Manager" },
        { 6, "Paint Studio" },
        { 3, "New Document" },
        { 9, "Cycle Theme" },
        { 1, "System Diagnostics" }
    };

    int32_t start_y = my + CONTEXT_MENU_PAD;
    for (int32_t i = 0; i < 6; ++i) {
        int32_t row_y;
        if (i < 4) {
            row_y = start_y + i * CONTEXT_MENU_ROW_H;
        } else {
            row_y = start_y + 4 * CONTEXT_MENU_ROW_H + CONTEXT_MENU_SEP_H + (i - 4) * CONTEXT_MENU_ROW_H;
        }
        if (i == 4) {
            int32_t sep_y = start_y + 4 * CONTEXT_MENU_ROW_H + CONTEXT_MENU_SEP_H / 2;
            gfx_fill_rect(mx + 10, sep_y, mw - 20, 1, theme->panel_border);
        }

        int32_t tile_x = mx + 12;
        int32_t tile_y = row_y + (CONTEXT_MENU_ROW_H - 18) / 2;
        Color base = g_icon_tiles[entries[i].kind < 9 ? entries[i].kind : 7];
        gfx_fill_rounded_rect(tile_x, tile_y, 18, 18, 4,
                              lighten_color(base, 12));
        draw_pictogram(entries[i].kind, tile_x + 9, tile_y + 9, 6,
                       Color(244, 247, 252, 255), theme->accent, base);

        font_draw_string(mx + 38, row_y + 5, entries[i].label, theme->panel_text);
    }
}

// -----------------------------------------------------------------------------
// Taskbar
// -----------------------------------------------------------------------------
static int32_t taskbar_tray_x(int32_t screen_w) {
    return screen_w - TASKBAR_TRAY_W - 6;
}

static int32_t taskbar_tab_width(int32_t screen_w, size_t win_count) {
    int32_t start_x = TASKBAR_START_X + DESKTOP_START_BTN_W + 10;
    int32_t avail = taskbar_tray_x(screen_w) - 8 - start_x;
    if (win_count == 0) return TASKBAR_TAB_W;
    int32_t gaps = static_cast<int32_t>(win_count - 1) * TASKBAR_TAB_GAP;
    int32_t w = (avail - gaps) / static_cast<int32_t>(win_count);
    if (w > TASKBAR_TAB_W) w = TASKBAR_TAB_W;
    if (w < 48) w = 48;
    return w;
}

static void format_tab_title(const char* title, int32_t max_chars, char* out, size_t out_size) {
    if (!title || !out || out_size == 0) return;
    if (max_chars < 3) max_chars = 3;
    if (max_chars > static_cast<int32_t>(out_size) - 1) max_chars = static_cast<int32_t>(out_size) - 1;

    size_t base_len = 0;
    while (title[base_len]) {
        if (title[base_len] == ' ' && title[base_len + 1] == '-' && title[base_len + 2] == ' ') {
            break;
        }
        base_len++;
    }

    size_t n = 0;
    if (base_len <= static_cast<size_t>(max_chars)) {
        while (n < base_len && n < out_size - 1) {
            out[n] = title[n];
            n++;
        }
    } else {
        size_t keep = static_cast<size_t>(max_chars - 2);
        while (keep > 0 && title[keep - 1] == ' ') keep--;
        for (size_t i = 0; i < keep && n < out_size - 1; ++i) {
            out[n++] = title[i];
        }
        out[n++] = '.';
        if (n < out_size - 1) out[n++] = '.';
    }
    out[n] = '\0';
}

static void render_taskbar(int32_t screen_w, int32_t screen_h) {
    const Theme* theme = theme_get_current();
    int32_t tb_y = screen_h - DESKTOP_TASKBAR_HEIGHT;

    gfx_draw_gradient_v(0, tb_y, screen_w, DESKTOP_TASKBAR_HEIGHT,
                        theme->taskbar_top, theme->taskbar_bottom);
    gfx_fill_rect(0, tb_y, screen_w, 1, theme->taskbar_highlight);
    gfx_fill_rect(0, tb_y + 1, screen_w, 1, Color(0, 0, 0, 24));

    // Start button
    int32_t btn_x = TASKBAR_START_X;
    int32_t btn_y = tb_y + 4;
    Color btn_bg = g_start_menu_open ? theme->start_btn_active : theme->start_btn_bg;
    gfx_fill_rounded_gradient_v(btn_x, btn_y, DESKTOP_START_BTN_W, DESKTOP_START_BTN_H, 7,
                                lighten_color(btn_bg, 10), btn_bg);
    gfx_draw_rounded_rect(btn_x, btn_y, DESKTOP_START_BTN_W, DESKTOP_START_BTN_H, 7,
                          g_start_menu_open ? theme->accent : theme->start_btn_border);

    // Start emblem: ring + core
    int32_t ex = btn_x + 16;
    int32_t ey = btn_y + 12;
    gfx_draw_circle(ex, ey, 6, theme->accent);
    gfx_draw_circle(ex, ey, 5, theme->accent);
    gfx_fill_circle(ex, ey, 2, theme->accent);
    font_draw_string(btn_x + 28, btn_y + 4, "Start", theme->taskbar_clock);

    // Window tabs
    size_t win_count = wm_get_window_count();
    int32_t tray_x = taskbar_tray_x(screen_w);
    int32_t tab_x = btn_x + DESKTOP_START_BTN_W + 10;
    int32_t tab_w = taskbar_tab_width(screen_w, win_count);
    int32_t tab_chars = (tab_w - 12) / 8;
    if (tab_chars < 4) tab_chars = 4;

    for (size_t i = 0; i < win_count; ++i) {
        Window* win = wm_get_window_by_index(i);
        if (!win) continue;
        if (tab_x + tab_w > tray_x - 8) break;

        bool active = (win->is_focused && win->state != WS_MINIMIZED);
        bool minimized = (win->state == WS_MINIMIZED);
        Color tab_bg = active ? theme->tab_active
                              : (minimized ? with_alpha(theme->panel_raised, 90) : theme->tab_inactive);
        gfx_fill_rounded_rect(tab_x, tb_y + 4, tab_w, TASKBAR_TAB_H, 6, tab_bg);
        if (active) {
            gfx_draw_rounded_rect(tab_x, tb_y + 4, tab_w, TASKBAR_TAB_H, 6, theme->tab_border);
            gfx_fill_rounded_rect(tab_x + 10, tb_y + 26, tab_w - 20, 2, 1, theme->accent);
        }

        char trunc_title[20];
        format_tab_title(win->title, tab_chars, trunc_title, sizeof(trunc_title));

        font_draw_string(tab_x + 8, tb_y + 8, trunc_title,
                         active ? theme->taskbar_clock : theme->taskbar_text);

        tab_x += tab_w + TASKBAR_TAB_GAP;
    }

    // System tray
    gfx_fill_rect(tray_x - 10, tb_y + 7, 1, 18, theme->panel_border);
    int32_t ty = tb_y + 8;

    gfx_fill_circle(tray_x + 3, ty + 8, 3, theme->accent);
    font_draw_string(tray_x + 12, ty, "x86_64", theme->taskbar_text);
    gfx_fill_rect(tray_x + 68, ty + 3, 1, 10, theme->panel_border);
    font_printf(tray_x + 78, ty, theme->taskbar_clock, COLOR_TRANSPARENT,
                "%02u:%02u:%02u", g_system_time.hours, g_system_time.minutes, g_system_time.seconds);
}

// -----------------------------------------------------------------------------
// Start menu geometry & rendering
// -----------------------------------------------------------------------------
static Rect start_menu_rect(int32_t screen_w, int32_t screen_h) {
    UNUSED(screen_w);
    int32_t sm_x = START_MENU_X;
    int32_t sm_y = screen_h - DESKTOP_TASKBAR_HEIGHT - START_MENU_H - 4;
    if (sm_y < 4) sm_y = 4;
    return Rect(sm_x, sm_y, START_MENU_W, START_MENU_H);
}

static int32_t start_menu_item_at(const Rect& menu, int32_t x, int32_t y) {
    if (y < menu.y + START_MENU_PAD_TOP) return -1;
    int32_t top = menu.y + START_MENU_PAD_TOP + START_MENU_HEADER_H;
    int32_t rel = y - top;
    int32_t apps_h = 9 * START_MENU_ROW_H;
    if (rel < apps_h) {
        return rel / START_MENU_ROW_H; // 0..8
    }
    if (rel < apps_h + START_MENU_SEP_H) {
        return -1;
    }
    int32_t reboot_rel = rel - (apps_h + START_MENU_SEP_H);
    if (reboot_rel < START_MENU_ROW_H) {
        return 10;
    }
    UNUSED(x);
    return -1;
}

static void render_start_menu(int32_t screen_w, int32_t screen_h) {
    if (!g_start_menu_open) return;

    const Theme* theme = theme_get_current();
    Rect menu = start_menu_rect(screen_w, screen_h);
    int32_t sm_x = menu.x;
    int32_t sm_y = menu.y;
    int32_t sm_w = menu.width;
    int32_t sm_h = menu.height;

    draw_soft_shadow(sm_x, sm_y, sm_w, sm_h, 10, 34);
    gfx_fill_rounded_rect(sm_x, sm_y, sm_w, sm_h, 10, theme->menu_bg);
    gfx_draw_rounded_rect(sm_x, sm_y, sm_w, sm_h, 10, theme->menu_border);
    gfx_draw_rounded_rect(sm_x + 1, sm_y + 1, sm_w - 2, sm_h - 2, 9, Color(255, 255, 255, 10));

    // Header
    int32_t emblem_x = sm_x + 26;
    int32_t emblem_y = sm_y + 32;
    gfx_draw_circle(emblem_x, emblem_y, 10, theme->accent);
    gfx_draw_circle(emblem_x, emblem_y, 9, theme->accent);
    gfx_fill_circle(emblem_x, emblem_y, 4, theme->accent);
    gfx_fill_rect(emblem_x - 2, emblem_y - 1, 5, 3, theme->panel_raised);
    font_draw_string(sm_x + 44, sm_y + 14, "Oxygen Low's Software", theme->panel_text);
    font_draw_string(sm_x + 44, sm_y + 32, "x86_64 Desktop Edition", theme->text_muted);

    int32_t divider_y = sm_y + START_MENU_PAD_TOP + START_MENU_HEADER_H - 3;
    gfx_fill_rect(sm_x + 10, divider_y, sm_w - 20, 1, theme->panel_border);

    struct StartEntry { int32_t kind; const char* label; };
    static const StartEntry apps[9] = {
        { 0, "Terminal Shell" },
        { 1, "System Information" },
        { 2, "Calculator" },
        { 3, "Text Editor" },
        { 4, "File Explorer" },
        { 5, "Task Manager" },
        { 6, "Paint Studio" },
        { 7, "Setup & Recovery" },
        { 8, "Services" }
    };

    int32_t top = sm_y + START_MENU_PAD_TOP + START_MENU_HEADER_H;
    for (int32_t i = 0; i < 9; ++i) {
        int32_t row_y = top + i * START_MENU_ROW_H;
        int32_t tile_x = sm_x + 12;
        int32_t tile_y = row_y + (START_MENU_ROW_H - 18) / 2;
        Color base = g_icon_tiles[apps[i].kind];
        gfx_fill_rounded_rect(tile_x, tile_y, 18, 18, 4, lighten_color(base, 12));
        draw_pictogram(apps[i].kind, tile_x + 9, tile_y + 9, 6,
                       Color(244, 247, 252, 255), theme->accent, base);
        Color label_col = (i == 7) ? theme->accent : theme->panel_text;
        font_draw_string(sm_x + 38, row_y + 5, apps[i].label, label_col);
    }

    // Separator + reboot row
    int32_t sep_y = top + 9 * START_MENU_ROW_H + START_MENU_SEP_H / 2;
    gfx_fill_rect(sm_x + 10, sep_y, sm_w - 20, 1, theme->panel_border);

    int32_t reboot_y = top + 9 * START_MENU_ROW_H + START_MENU_SEP_H;
    int32_t rtile_x = sm_x + 12;
    int32_t rtile_y = reboot_y + (START_MENU_ROW_H - 18) / 2;
    Color rbase = g_icon_tiles[9];
    gfx_fill_rounded_rect(rtile_x, rtile_y, 18, 18, 4, lighten_color(rbase, 12));
    draw_pictogram(10, rtile_x + 9, rtile_y + 9, 6,
                   Color(244, 247, 252, 255), theme->accent, rbase);
    font_draw_string(sm_x + 38, reboot_y + 5, "Reboot System", theme->panel_text);
}

// -----------------------------------------------------------------------------
// Clock & desktop lifecycle
// -----------------------------------------------------------------------------
static uint8_t cmos_read(uint8_t reg) {
    outb(0x70, reg);
    return inb(0x71);
}

static uint8_t bcd_to_bin(uint8_t val) {
    return (val & 0x0F) + ((val >> 4) * 10);
}

static void update_clock(void) {
    uint64_t uptime_ms = pit_get_uptime_ms();
    if (uptime_ms - g_last_time_update_ms < 500) {
        return;
    }
    g_last_time_update_ms = uptime_ms;

    uint8_t status_b = cmos_read(0x0B);
    uint8_t sec = cmos_read(0x00);
    uint8_t min = cmos_read(0x02);
    uint8_t hr  = cmos_read(0x04);

    bool is_bcd = !(status_b & 0x04);
    if (is_bcd) {
        sec = bcd_to_bin(sec);
        min = bcd_to_bin(min);
        hr  = bcd_to_bin(hr);
    }

    if (!(status_b & 0x02) && (hr & 0x80)) {
        hr = ((hr & 0x7F) + 12) % 24;
    }

    if (hr >= 24 || min >= 60 || sec >= 60) {
        uint64_t total_sec = uptime_ms / 1000;
        sec = static_cast<uint8_t>(total_sec % 60);
        min = static_cast<uint8_t>((total_sec / 60) % 60);
        hr  = static_cast<uint8_t>((total_sec / 3600) % 24);
    }

    if (g_system_time.seconds != sec) {
        g_desktop_dirty = true;
    }

    g_system_time.hours = hr;
    g_system_time.minutes = min;
    g_system_time.seconds = sec;
}

void desktop_init(void) {
    g_start_menu_open = false;
    g_context_menu_open = false;
    g_selected_icon_idx = -1;
    g_system_time = {12, 0, 0};
    g_last_time_update_ms = 0;
    g_desktop_dirty = true;
    layout_desktop_icons(static_cast<int32_t>(fb_get_width()),
                         static_cast<int32_t>(fb_get_height()));
    update_clock();

    serial_printf("[DESKTOP] Oxygen Low's Software desktop ready with clickable icons & context menu\n");
}

void desktop_toggle_start_menu(void) {
    g_start_menu_open = !g_start_menu_open;
    if (g_start_menu_open) g_context_menu_open = false;
    g_desktop_dirty = true;
}

bool desktop_is_start_menu_open(void) {
    return g_start_menu_open;
}

void desktop_open_context_menu(int32_t x, int32_t y) {
    int32_t screen_w = static_cast<int32_t>(fb_get_width());
    int32_t screen_h = static_cast<int32_t>(fb_get_height());

    if (x + CONTEXT_MENU_W + 4 > screen_w) x = screen_w - CONTEXT_MENU_W - 4;
    if (x < 4) x = 4;
    if (y + CONTEXT_MENU_H + 4 > screen_h - DESKTOP_TASKBAR_HEIGHT) {
        y = screen_h - DESKTOP_TASKBAR_HEIGHT - CONTEXT_MENU_H - 4;
    }
    if (y < 4) y = 4;

    g_context_menu_x = x;
    g_context_menu_y = y;
    g_context_menu_open = true;
    g_start_menu_open = false;
    g_desktop_dirty = true;
}

void desktop_close_context_menu(void) {
    g_context_menu_open = false;
    g_desktop_dirty = true;
}

bool desktop_is_context_menu_open(void) {
    return g_context_menu_open;
}

SystemTime desktop_get_system_time(void) {
    return g_system_time;
}

static bool title_starts_with(const char* title, const char* prefix) {
    if (!title || !prefix) return false;
    while (*prefix) {
        if (*title != *prefix) return false;
        title++;
        prefix++;
    }
    return true;
}

static Window* find_window_by_title_prefix(const char* prefix) {
    Window* w = wm_get_bottom_window();
    while (w) {
        if (title_starts_with(w->title, prefix)) {
            return w;
        }
        w = w->next;
    }
    return nullptr;
}

void desktop_launch_app(uint8_t app_id) {
    g_desktop_dirty = true;

    const char* title = nullptr;
    int32_t pref_w = 0, pref_h = 0;
    int32_t anchor_x_pct = 0, anchor_y_pct = 0;

    switch (app_id) {
        case 0: // Terminal
            title = "Terminal - Oxygen Low's Software";
            pref_w = 640; pref_h = 400; anchor_x_pct = 0; anchor_y_pct = 0;
            break;
        case 1: // SysInfo
            title = "System Information - Oxygen Low's Software";
            pref_w = 500; pref_h = 380; anchor_x_pct = 70; anchor_y_pct = 20;
            break;
        case 2: // Calculator
            title = "Calculator - Oxygen Low's Software";
            pref_w = 280; pref_h = 360; anchor_x_pct = 80; anchor_y_pct = 55;
            break;
        case 3: // Notepad
            title = "Notepad - Oxygen Low's Software";
            pref_w = 560; pref_h = 420; anchor_x_pct = 15; anchor_y_pct = 25;
            break;
        case 4: // Explorer
            title = "File Explorer - Oxygen Low's Software";
            pref_w = 620; pref_h = 420; anchor_x_pct = 35; anchor_y_pct = 50;
            break;
        case 5: // Task Manager
            title = "Task Manager - Oxygen Low's Software";
            pref_w = 520; pref_h = 360; anchor_x_pct = 55; anchor_y_pct = 35;
            break;
        case 6: // Paint
            title = "Paint Studio - Oxygen Low's Software";
            pref_w = 560; pref_h = 440; anchor_x_pct = 40; anchor_y_pct = 45;
            break;
        case 7: // Setup / OS
            title = "Oxygen Low's Software Setup & Maintenance";
            pref_w = 680; pref_h = 480; anchor_x_pct = 20; anchor_y_pct = 15;
            break;
        case 8: // Services
            title = "Services - Oxygen Low's Software";
            pref_w = 680; pref_h = 440; anchor_x_pct = 35; anchor_y_pct = 10;
            break;
        default:
            return;
    }

    // Restore/focus the app if it is already open; otherwise launch a new instance
    Window* existing = find_window_by_title_prefix(title);
    if (existing) {
        wm_restore_window(existing);
        return;
    }

    // Responsive default geometry: cap windows to a fraction of the usable
    // work area so even on a small VirtualBox fallback mode an app never
    // opens covering the whole screen.
    int32_t screen_w = static_cast<int32_t>(fb_get_width());
    int32_t screen_h = static_cast<int32_t>(fb_get_height());
    int32_t work_h = screen_h - DESKTOP_TASKBAR_HEIGHT;
    if (work_h < WINDOW_MIN_HEIGHT) work_h = screen_h;
    int32_t margin = 16;

    int32_t max_w = (screen_w * 78) / 100;
    if (max_w > screen_w - margin * 2) max_w = screen_w - margin * 2;
    if (max_w < 1) max_w = 1;
    int32_t max_h = (work_h * 78) / 100;
    if (max_h > work_h - margin * 2) max_h = work_h - margin * 2;
    if (max_h < 1) max_h = 1;

    int32_t width = pref_w;
    int32_t height = pref_h;
    if (width > max_w) width = max_w;
    if (height > max_h) height = max_h;
    if (width < WINDOW_MIN_WIDTH) width = (max_w >= WINDOW_MIN_WIDTH) ? WINDOW_MIN_WIDTH : max_w;
    if (height < WINDOW_MIN_HEIGHT) height = (max_h >= WINDOW_MIN_HEIGHT) ? WINDOW_MIN_HEIGHT : max_h;

    int32_t avail_x = screen_w - width - margin * 2;
    if (avail_x < 0) avail_x = 0;
    int32_t avail_y = work_h - height - margin * 2;
    if (avail_y < 0) avail_y = 0;
    int32_t x = margin + (avail_x * anchor_x_pct) / 100;
    int32_t y = margin + (avail_y * anchor_y_pct) / 100;

    Application* app = nullptr;
    switch (app_id) {
        case 0: app = new TerminalApp(); break;
        case 1: app = new SysInfoApp(); break;
        case 2: app = new CalculatorApp(); break;
        case 3: app = new NotepadApp(); break;
        case 4: app = new ExplorerApp(); break;
        case 5: app = new TaskMgrApp(); break;
        case 6: app = new PaintApp(); break;
        case 7: app = new InstallerApp(); break;
        case 8: app = new ServicesApp(); break;
        default: return;
    }

    if (!wm_create_window(title, x, y, width, height,
                          WF_TITLEBAR | WF_CLOSABLE | WF_MINIMIZABLE, app)) {
        delete app;
    }
}

void desktop_update(void) {
    update_clock();
}

void desktop_render(void) {
    MouseState ms = mouse_get_state();

    if (!g_desktop_dirty) {
        bool moved = cursor_update_position(ms.x, ms.y);
        if (moved) {
            fb_present_dirty();
        }
        return;
    }

    int32_t screen_w = static_cast<int32_t>(fb_get_width());
    int32_t screen_h = static_cast<int32_t>(fb_get_height());

    // 1. Wallpaper
    render_wallpaper(screen_w, screen_h);

    // 2. Clickable Desktop Icons
    render_desktop_icons(screen_w, screen_h);

    // 3. Windows
    wm_render();

    // 4. Taskbar
    render_taskbar(screen_w, screen_h);

    // 5. Start Menu (if open)
    render_start_menu(screen_w, screen_h);

    // 6. Context Menu (if open)
    render_context_menu();

    // 7. Software Mouse Cursor with Save-Behind Buffer
    cursor_save_behind(ms.x, ms.y);
    cursor_render(ms.x, ms.y);

    // 8. Swap to screen VRAM via dirty region presentation
    fb_mark_dirty_all();
    fb_present_dirty();

    g_desktop_dirty = false;
}

bool desktop_handle_mouse(int32_t x, int32_t y, uint8_t buttons) {
    if (buttons != 0) {
        g_desktop_dirty = true;
    }

    int32_t screen_w = static_cast<int32_t>(fb_get_width());
    int32_t screen_h = static_cast<int32_t>(fb_get_height());
    int32_t tb_y = screen_h - DESKTOP_TASKBAR_HEIGHT;

    // Check Right-Click for Desktop Context Menu
    if (buttons & 2) {
        Window* hit_win = wm_get_window_at(x, y);
        if (!hit_win && y < tb_y) {
            desktop_open_context_menu(x, y);
            return true;
        }
    }

    // Check Context Menu clicks
    if (g_context_menu_open) {
        int32_t mx = g_context_menu_x;
        int32_t my = g_context_menu_y;
        Rect menu_rect(mx, my, CONTEXT_MENU_W, CONTEXT_MENU_H);
        if (menu_rect.contains(x, y)) {
            if (buttons & 1) {
                int32_t item_idx = context_menu_action_at(mx, my, x, y);
                if (item_idx == 0) desktop_launch_app(0);
                else if (item_idx == 1) desktop_launch_app(5);
                else if (item_idx == 2) desktop_launch_app(6);
                else if (item_idx == 3) desktop_launch_app(3);
                else if (item_idx == 5) theme_cycle_next();
                else if (item_idx == 6) desktop_launch_app(1);

                desktop_close_context_menu();
                return true;
            }
            return true;
        } else if (buttons & 1) {
            desktop_close_context_menu();
        }
    }

    // Check Start Button
    Rect start_btn(TASKBAR_START_X, tb_y + 4, DESKTOP_START_BTN_W, DESKTOP_START_BTN_H);
    if (start_btn.contains(x, y)) {
        if (buttons & 1) {
            desktop_toggle_start_menu();
            return true;
        }
    }

    // Check Start Menu Clicks
    if (g_start_menu_open) {
        Rect start_menu = start_menu_rect(screen_w, screen_h);
        if (start_menu.contains(x, y)) {
            if (buttons & 1) {
                int32_t item_idx = start_menu_item_at(start_menu, x, y);
                if (item_idx >= 0 && item_idx <= 8) {
                    desktop_launch_app(static_cast<uint8_t>(item_idx));
                    g_start_menu_open = false;
                } else if (item_idx == 10) {
                    outb(0x64, 0xFE);
                }
                // Clicking the header area keeps the menu open.
                return true;
            }
            return true;
        } else if (buttons & 1) {
            g_start_menu_open = false;
        }
    }

    // Check Taskbar Tabs
    if (y >= tb_y) {
        if (buttons & 1) {
            size_t win_count = wm_get_window_count();
            int32_t tab_x = TASKBAR_START_X + DESKTOP_START_BTN_W + 10;
            int32_t tray_x = taskbar_tray_x(screen_w);
            int32_t tab_w = taskbar_tab_width(screen_w, win_count);

            for (size_t i = 0; i < win_count; ++i) {
                Window* win = wm_get_window_by_index(i);
                if (!win) continue;
                if (tab_x + tab_w > tray_x - 8) break;

                Rect tab_rect(tab_x, tb_y + 4, tab_w, TASKBAR_TAB_H);
                if (tab_rect.contains(x, y)) {
                    if (win->state == WS_MINIMIZED || !win->is_focused) {
                        wm_restore_window(win);
                    } else {
                        wm_minimize_window(win);
                    }
                    return true;
                }
                tab_x += tab_w + TASKBAR_TAB_GAP;
            }
        }
        return true;
    }

    // Forward to Window Manager first
    bool wm_handled = false;
    if (buttons & 1) {
        wm_handled = wm_handle_mouse_down(x, y, buttons);
    } else {
        wm_handled = wm_handle_mouse_up(x, y, buttons);
    }

    // If Window Manager didn't intercept, check Desktop Icons
    if (!wm_handled && (buttons & 1)) {
        layout_desktop_icons(screen_w, screen_h);
        for (size_t i = 0; i < DESKTOP_ICON_COUNT; ++i) {
            const DesktopIcon& icon = g_desktop_icons[i];
            Rect icon_rect(icon.x, icon.y, icon.w, icon.h);
            if (icon_rect.contains(x, y)) {
                g_selected_icon_idx = static_cast<int32_t>(i);
                desktop_launch_app(static_cast<uint8_t>(i));
                return true;
            }
        }
        g_selected_icon_idx = -1;
    }

    return wm_handled;
}

bool desktop_handle_key(uint8_t scancode, char ascii) {
    g_desktop_dirty = true;
    return wm_handle_key_down(scancode, ascii);
}
