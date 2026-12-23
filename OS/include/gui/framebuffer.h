#ifndef OXYGEN_GUI_FRAMEBUFFER_H
#define OXYGEN_GUI_FRAMEBUFFER_H

#include "types.h"
#include "boot/multiboot2.h"

struct FramebufferConfig {
    uint64_t phys_addr;
    uint32_t* virt_addr;      // Virtual address mapped in kernel paging
    uint32_t* backbuffer;     // Heap-allocated double buffer
    uint32_t  width;          // Screen width in pixels (e.g. 1024)
    uint32_t  height;         // Screen height in pixels (e.g. 768)
    uint32_t  pitch;          // Scanline width in bytes (e.g. 4096)
    uint8_t   bpp;            // Bits per pixel (32)
    uint8_t   red_pos, red_size;
    uint8_t   green_pos, green_size;
    uint8_t   blue_pos, blue_size;
    bool      is_initialized;
};

#ifdef __cplusplus
extern "C" {
#endif

bool               fb_init(uint64_t multiboot_info_addr);
FramebufferConfig* fb_get_config(void);
uint32_t           fb_get_width(void);
uint32_t           fb_get_height(void);
uint32_t           fb_get_pitch(void);
uint8_t            fb_get_bpp(void);
bool               fb_mode_fits_buffers(uint32_t width, uint32_t height, uint32_t bpp);
bool               fb_apply_mode(uint32_t width, uint32_t height, uint32_t bpp);
uint64_t           fb_get_vram_capacity(void);
void               fb_set_vram_capacity(uint64_t bytes);
uint32_t*          fb_get_backbuffer(void);
uint32_t*          fb_get_frontbuffer(void);
void               fb_swap_buffers(void);
void               fb_swap_rect(int32_t x, int32_t y, int32_t w, int32_t h);

// Dirty region tracking
void               fb_mark_dirty(int32_t x, int32_t y, int32_t w, int32_t h);
void               fb_mark_dirty_all(void);
bool               fb_is_dirty(void);
void               fb_clear_dirty(void);
void               fb_present_dirty(void);

#ifdef __cplusplus
}
#endif

#endif // OXYGEN_GUI_FRAMEBUFFER_H
