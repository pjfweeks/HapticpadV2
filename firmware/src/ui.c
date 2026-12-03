#include "ui.h"

#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#include "board.h"
#include "gfx.h"
#include "show.h"
#include "ini.h"
#include "hid.h"
#include "ipc.h"
#include "led.h"
#include "log.h"
#include "macro.h"
#include "profile.h"
#include "settings.h"
#include "ssd1309.h"
#include "system.h"
#include "storage.h"

#include "hardware/watchdog.h"
#include "pico/bootrom.h"
#include "pico/stdlib.h"

#define TAG "ui"

/* The profile screen's grid (see draw_profile). */
#define STRIP_Y   26                    /* the name strip: y 26..38 */
#define STRIP_H   13
#define CELL_W    42                    /* cells at x 0, 43, 86 */
#define CELL_X(c) ((c) * (CELL_W + 1))

#define REDRAW_INTERVAL_MS 100      /* upper bound; normally event-driven */
#define TOAST_MS          1400

static hp_screen_t s_screen = HP_SCREEN_BOOT;
static hp_screen_t s_screen_before_saver = HP_SCREEN_PROFILE;
static hp_screen_t s_screen_before_show  = HP_SCREEN_PROFILE;
/* A key that ended a show: its release (and any repeat) is not a press. */
static bool        s_swallow[HP_BTN_COUNT];
static bool        s_dirty = true;
static uint32_t    s_last_activity_ms;
static uint32_t    s_last_draw_ms;

static char     s_toast[24];
static uint32_t s_toast_until;

static int  s_menu_index;
static int  s_menu_scroll;
static bool s_menu_editing;
/* The settings as they were when editing began, for CANCEL. */
static hp_settings_t s_menu_before_edit;

static int  s_list_index;

/* Set when NEXT+PREV fire the menu toggle, so the releases that follow do not
 * also switch profiles. */
static bool s_combo_used[HP_BTN_COUNT];

/* ------------------------------------------------------------------ */
/* Menu model                                                          */
/* ------------------------------------------------------------------ */

typedef enum {
    MI_BACK = 0, MI_LED_MODE, MI_LED_BRIGHT, MI_HAPTIC, MI_DETENTS,
    MI_CONTRAST, MI_SCREENSAVER, MI_FLIP, MI_ENC_INVERT,
    MI_PROFILES, MI_CALIBRATE, MI_SAVE, MI_BOOTSEL, MI_REBOOT,
    MI_COUNT
} menu_id_t;

static const char *const k_menu_labels[MI_COUNT] = {
    "Back", "LED mode", "Brightness", "Haptic", "Detents",
    "Contrast", "Screensaver", "Flip screen", "Wheel invert",
    "Profiles", "Calibrate", "Save now", "Firmware update", "Restart",
};

/* True for entries that hold a value rather than performing an action. */
static bool menu_is_editable(menu_id_t id) {
    switch (id) {
        case MI_LED_MODE: case MI_LED_BRIGHT: case MI_HAPTIC: case MI_DETENTS:
        case MI_CONTRAST: case MI_SCREENSAVER: case MI_FLIP: case MI_ENC_INVERT:
            return true;
        default:
            return false;
    }
}

/* A value the active profile has taken over is shown in brackets.  The
 * device-wide setting can still be changed: the row shows it while it is being
 * edited, and the pad uses it on profiles that do not override it. */
static void menu_format_value(menu_id_t id, char *buf, size_t size) {
    hp_settings_t *cfg = hp_settings();
    const hp_profile_t *p = hp_profile_current();
    /* While a row is being edited it shows the pad-wide value it is changing,
     * even when the profile overrides it: otherwise the wheel changes a value
     * that is not on screen, and the edit looks like it does nothing. */
    const bool editing = s_menu_editing && (int)id == s_menu_index;
    switch (id) {
        case MI_LED_MODE:
            if (hp_profile_overrides_led_mode() && !editing) {
                snprintf(buf, size, "[%s]", hp_led_mode_name(p->led.mode));
            } else {
                snprintf(buf, size, "%s", hp_led_mode_name(cfg->led_mode));
            }
            break;
        case MI_LED_BRIGHT:
            if (hp_profile_overrides_led_brightness() && !editing) {
                snprintf(buf, size, "[%d%%]", (p->led.brightness * 100) / 255);
            } else {
                snprintf(buf, size, "%d%%", (cfg->led_brightness * 100) / 255);
            }
            break;
        case MI_HAPTIC:
            if (p->strength > 0.0f && !editing) snprintf(buf, size, "[%.1f]", (double)p->strength);
            else                                snprintf(buf, size, "%.1f", (double)cfg->haptic_strength);
            break;
        case MI_DETENTS:
            if (p->detents && !editing) snprintf(buf, size, "[%u]", p->detents);
            else                        snprintf(buf, size, "%u", cfg->haptic_detents);
            break;
        case MI_CONTRAST:    snprintf(buf, size, "%d%%", (cfg->contrast * 100) / 255); break;
        case MI_SCREENSAVER:
            if (cfg->screensaver_sec == 0) snprintf(buf, size, "off");
            else snprintf(buf, size, "%us", cfg->screensaver_sec);
            break;
        case MI_FLIP:        snprintf(buf, size, "%s", cfg->flip ? "yes" : "no"); break;
        case MI_ENC_INVERT:  snprintf(buf, size, "%s", cfg->encoder_invert ? "yes" : "no"); break;
        default:             buf[0] = '\0'; break;
    }
}

static int clamp_int(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

static void menu_adjust(menu_id_t id, int delta) {
    hp_settings_t *cfg = hp_settings();
    switch (id) {
        case MI_LED_MODE:
            cfg->led_mode = (hp_led_mode_t)(((int)cfg->led_mode + delta + HP_LED_MODE_COUNT)
                                            % HP_LED_MODE_COUNT);
            break;
        case MI_LED_BRIGHT:
            cfg->led_brightness = (uint8_t)clamp_int(cfg->led_brightness + delta * 16, 0, 255);
            break;
        case MI_HAPTIC: {
            float v = cfg->haptic_strength + (float)delta * 0.2f;
            cfg->haptic_strength = v < 0.2f ? 0.2f : (v > 5.0f ? 5.0f : v);
            break;
        }
        case MI_DETENTS:
            /* One click at a time over the whole range SET allows (and the
             * configurator, since its sliders went to 1-200); steps of 2 from 2 to 100 turned an odd
             * value into an even one and pulled 150 down to 100. */
            cfg->haptic_detents = (uint16_t)clamp_int(cfg->haptic_detents + delta, 1, 200);
            break;
        case MI_CONTRAST:
            cfg->contrast = (uint8_t)clamp_int(cfg->contrast + delta * 16, 0, 255);
            break;
        case MI_SCREENSAVER:
        {
            /* The wheel goes up to 15 minutes.  A longer time set over serial
             * can be turned down, but the first click must not cut it to 900. */
            int hi = cfg->screensaver_sec > 900 ? cfg->screensaver_sec : 900;
            cfg->screensaver_sec = (uint16_t)clamp_int(cfg->screensaver_sec + delta * 30, 0, hi);
            break;
        }
        case MI_FLIP:       cfg->flip = !cfg->flip; break;
        case MI_ENC_INVERT: cfg->encoder_invert = !cfg->encoder_invert; break;
        default: return;
    }
    hp_settings_apply();
    hp_settings_touch();
    hp_ui_invalidate();
}

/* ------------------------------------------------------------------ */
/* Screen transitions                                                  */
/* ------------------------------------------------------------------ */

static void go(hp_screen_t screen) {
    s_screen = screen;
    s_menu_editing = false;
    hp_ui_invalidate();
}

void hp_ui_show_profile(void) { go(HP_SCREEN_PROFILE); }

void hp_ui_show_begin(void) {
    hp_ui_notify_activity();          /* wakes the panel and the motor */
    if (s_screen != HP_SCREEN_SHOW) s_screen_before_show = s_screen;
    go(HP_SCREEN_SHOW);
}

void hp_ui_show_end(void) {
    if (s_screen == HP_SCREEN_SHOW) go(s_screen_before_show);
}

void hp_ui_invalidate(void) { s_dirty = true; }
hp_screen_t hp_ui_screen(void) { return s_screen; }

void hp_ui_notify_activity(void) {
    s_last_activity_ms = to_ms_since_boot(get_absolute_time());
    if (s_screen == HP_SCREEN_SCREENSAVER) {
        hp_disp_power(true);
        hp_led_set_suspended(false);

        hp_haptic_cmd_t cmd;
        hp_ipc_cmd_get(&cmd);
        cmd.enabled = true;
        hp_ipc_cmd_set(&cmd);

        go(s_screen_before_saver);
    }
}

void hp_ui_toast(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(s_toast, sizeof s_toast, fmt, ap);
    va_end(ap);
    s_toast_until = to_ms_since_boot(get_absolute_time()) + TOAST_MS;
    hp_ui_invalidate();
}

static void enter_screensaver(void) {
    if (s_screen == HP_SCREEN_SCREENSAVER) return;
    s_screen_before_saver = s_screen;

    hp_disp_power(false);
    hp_led_set_suspended(true);

    /* Park the motor too: it is the largest consumer on the board and there
     * is nothing to feel while nobody is at the desk. */
    hp_haptic_cmd_t cmd;
    hp_ipc_cmd_get(&cmd);
    cmd.enabled = false;
    hp_ipc_cmd_set(&cmd);

    s_screen = HP_SCREEN_SCREENSAVER;
    HP_LOGD(TAG, "screensaver on");
}

/* ------------------------------------------------------------------ */
/* Drawing                                                             */
/* ------------------------------------------------------------------ */

static void draw_header(const char *text, const char *right) {
    hp_gfx_fill(0, 0, HP_DISP_W, 11, HP_INK_ON);
    hp_gfx_text_clipped(2, 2, text, 1, right ? 96 : 124, HP_INK_OFF);
    if (right) {
        int w = hp_gfx_text_width(right, 1);
        hp_gfx_text(HP_DISP_W - w - 2, 2, right, 1, HP_INK_OFF);
    }
}

static void draw_profile(void) {
    const hp_profile_t *p = hp_profile_current();

    if (hp_profile_count() == 0) {
        uint32_t chip = hp_storage_flash_chip_bytes();
        if (!hp_storage_ready() && chip && chip < 16u * 1024u * 1024u) {
            /* A 4 MB RP2040-Plus: storage.c refuses to write past its end. */
            char line[24];
            snprintf(line, sizeof line, "This board has %lu MB", (unsigned long)(chip >> 20));
            hp_gfx_text_centered(64, 22, "Needs the 16 MB board", 1, HP_INK_ON);
            hp_gfx_text_centered(64, 36, line, 1, HP_INK_ON);
        } else if (!hp_storage_ready()) {
            hp_gfx_text_centered(64, 22, "Storage unavailable", 1, HP_INK_ON);
            hp_gfx_text_centered(64, 36, "See INFO over USB", 1, HP_INK_ON);
        } else {
            hp_gfx_text_centered(64, 22, "No profiles", 1, HP_INK_ON);
            hp_gfx_text_centered(64, 36, "Add one in the", 1, HP_INK_ON);
            hp_gfx_text_centered(64, 46, "configurator", 1, HP_INK_ON);
        }
        return;
    }

    /* The v1 layout: three cells along the top and three along the bottom,
     * each beside its key, and the profile's name in a strip across the
     * middle between two lines.  Top cells put the icon at the top edge with the
     * label under it; bottom cells the other way up, so every icon sits
     * next to its key.  preview.py and preview.js draw the same. */
    char counter[16];
    snprintf(counter, sizeof counter, "%d/%d", hp_profile_active() + 1, hp_profile_count());
    int cw = hp_gfx_text_width(counter, 1);
    hp_gfx_hline(0, STRIP_Y, HP_DISP_W, HP_INK_ON);              /* open at both ends */
    hp_gfx_hline(0, STRIP_Y + STRIP_H - 1, HP_DISP_W, HP_INK_ON);
    hp_gfx_text_clipped(3, STRIP_Y + 3, p->name, 1, HP_DISP_W - cw - 10, HP_INK_ON);
    hp_gfx_text(HP_DISP_W - cw - 3, STRIP_Y + 3, counter, 1, HP_INK_ON);
    for (int c = 1; c < 3; c++) {
        hp_gfx_vline(CELL_X(c) - 1, 0, STRIP_Y, HP_INK_ON);
        hp_gfx_vline(CELL_X(c) - 1, STRIP_Y + STRIP_H, HP_DISP_H - STRIP_Y - STRIP_H, HP_INK_ON);
    }

    for (int i = 0; i < HP_MACRO_COUNT; i++) {
        const hp_button_t *b = &p->buttons[i];
        bool top = i < 3;
        int x = CELL_X(i % 3);
        int y = top ? 0 : STRIP_Y + STRIP_H;
        int h = top ? STRIP_Y : HP_DISP_H - y;
        int tw = hp_gfx_small_width(b->label);
        int tx = tw <= CELL_W - 2 ? x + (CELL_W - tw) / 2 : x + 1;

        /* Icon 16 px against the key, label in 3x5 capitals 2 px from both
         * it and the strip. */
        if (b->has_icon) {
            int iy = top ? 1 : HP_DISP_H - 16;
            hp_gfx_icon16(x + (CELL_W - 16) / 2, iy, b->icon);
            if (b->label[0]) {
                int ly = top ? 19 : y + 2;
                hp_gfx_small_text_clipped(tx, ly, b->label, CELL_W - 2, HP_INK_ON);
            }
        } else if (b->label[0]) {
            hp_gfx_small_text_clipped(tx, y + (h - 5) / 2, b->label, CELL_W - 2, HP_INK_ON);
        }

        /* A pressed key inverts its cell, so it is obvious which macro ran. */
        if (hp_input_is_down(i)) {
            for (int yy = y; yy < y + h; yy++) hp_gfx_hline(x, yy, CELL_W, HP_INK_XOR);
        }
    }
}

/* Labels for the three keys above the screen, each over its key, in the
 * same cells as the profile screen; NULL leaves a cell empty. */
static void draw_key_hints(const char *k1, const char *k2, const char *k3) {
    const char *labels[3] = {k1, k2, k3};
    for (int c = 0; c < 3; c++) {
        if (c) hp_gfx_vline(CELL_X(c) - 1, 0, 8, HP_INK_ON);
        if (!labels[c]) continue;
        int w = hp_gfx_small_width(labels[c]);
        hp_gfx_small_text_clipped(CELL_X(c) + (CELL_W - w) / 2, 1, labels[c], CELL_W, HP_INK_ON);
    }
    hp_gfx_hline(0, 8, HP_DISP_W, HP_INK_ON);
}

static void draw_menu(void) {
    /* Key 2 backs out, key 3 picks: the labels say what each does now. */
    menu_id_t id = (menu_id_t)s_menu_index;
    if (s_menu_editing)           draw_key_hints("SETTINGS", "CANCEL", "DONE");
    else if (menu_is_editable(id)) draw_key_hints("SETTINGS", "BACK", "EDIT");
    else                           draw_key_hints("SETTINGS", "BACK", "SELECT");

    const int rows = 4, line_h = 12;
    for (int r = 0; r < rows; r++) {
        int idx = s_menu_scroll + r;
        if (idx >= MI_COUNT) break;

        int y = 14 + r * line_h;
        bool selected = (idx == s_menu_index);

        if (selected) hp_gfx_fill(0, y - 1, HP_DISP_W, line_h - 1, HP_INK_ON);
        hp_ink_t ink = selected ? HP_INK_OFF : HP_INK_ON;

        hp_gfx_text(4, y, k_menu_labels[idx], 1, ink);

        char value[16];
        menu_format_value((menu_id_t)idx, value, sizeof value);
        if (value[0]) {
            int w = hp_gfx_text_width(value, 1);
            if (s_menu_editing && selected) {
                hp_gfx_text(HP_DISP_W - w - 12, y, "<", 1, ink);
                hp_gfx_text(HP_DISP_W - 6,      y, ">", 1, ink);
            }
            hp_gfx_text(HP_DISP_W - w - 8, y, value, 1, ink);
        }
    }

    /* Scrollbar: cheap orientation cue on a four-line window over 14 items. */
    int track = HP_DISP_H - 14;
    int knob = track * rows / MI_COUNT;
    int pos  = track * s_menu_scroll / MI_COUNT;
    hp_gfx_vline(HP_DISP_W - 1, 14, track, HP_INK_ON);
    hp_gfx_fill(HP_DISP_W - 2, 14 + pos, 2, knob > 3 ? knob : 3, HP_INK_ON);
}

static void draw_profile_list(void) {
    /* As v1 drew it: every profile by name, the highlighted one inverted and
     * held in the middle of the screen while the wheel scrolls the rest past
     * it.  NEXT or PREV (or key 1) picks it. */
    const int line_h = 10, mid = 27;
    int count = hp_profile_count();
    if (count == 0) {
        hp_gfx_text_centered(64, 28, "No profiles", 1, HP_INK_ON);
        return;
    }
    for (int idx = 0; idx < count; idx++) {
        int y = mid + (idx - s_list_index) * line_h;
        if (y < -line_h || y > HP_DISP_H) continue;
        bool selected = idx == s_list_index;
        if (selected) hp_gfx_fill(0, y - 2, HP_DISP_W, line_h, HP_INK_ON);
        hp_ink_t ink = selected ? HP_INK_OFF : HP_INK_ON;
        hp_gfx_text_clipped(4, y, hp_profile_name(idx), 1, 112, ink);
        if (idx == hp_profile_active()) hp_gfx_text(HP_DISP_W - 9, y, "*", 1, ink);
    }
}

static void draw_calibrate(void) {
    hp_haptic_state_t st;
    hp_ipc_state_get(&st);

    draw_header("Motor", st.ready ? "ready" : "aligning");

    char line[32];
    snprintf(line, sizeof line, "angle %+7.2f rad", (double)st.angle);
    hp_gfx_text(2, 16, line, 1, HP_INK_ON);
    snprintf(line, sizeof line, "speed %+7.2f r/s", (double)st.velocity);
    hp_gfx_text(2, 26, line, 1, HP_INK_ON);
    snprintf(line, sizeof line, "Uq    %+7.2f V", (double)st.voltage_q);
    hp_gfx_text(2, 36, line, 1, HP_INK_ON);
    snprintf(line, sizeof line, "loop  %lu Hz", (unsigned long)st.loop_hz);
    hp_gfx_text(2, 46, line, 1, HP_INK_ON);

    if (st.fault) {
        snprintf(line, sizeof line, "FAULT %u", st.fault);
        hp_gfx_text(2, 56, line, 1, HP_INK_ON);
    } else {
        hp_gfx_text(2, 56, "any key to exit", 1, HP_INK_ON);
    }
}

static void draw_boot(void) {
    hp_gfx_text_centered(64, 20, "HapticPad", 2, HP_INK_ON);
    hp_gfx_text_centered(64, 44, HP_FW_VERSION, 1, HP_INK_ON);
}

static void draw_toast(void) {
    int w = hp_gfx_text_width(s_toast, 1) + 10;
    int x = (HP_DISP_W - w) / 2;
    hp_gfx_fill(x, 24, w, 15, HP_INK_OFF);
    hp_gfx_rect(x, 24, w, 15, HP_INK_ON);
    hp_gfx_text_centered(64, 29, s_toast, 1, HP_INK_ON);
}

/* Renders and waits for the frame to reach the panel.  Only used on the way
 * out of the firmware, where there is no next iteration to finish the job. */
static void render(void);

static void render_now(void) {
    while (hp_disp_busy()) hp_disp_task();
    render();
    while (hp_disp_busy()) hp_disp_task();
}

static void render(void) {
    hp_gfx_clear();

    switch (s_screen) {
        case HP_SCREEN_BOOT:         draw_boot(); break;
        case HP_SCREEN_PROFILE:      draw_profile(); break;
        case HP_SCREEN_PROFILE_LIST: draw_profile_list(); break;
        case HP_SCREEN_MENU:         draw_menu(); break;
        case HP_SCREEN_CALIBRATE:    draw_calibrate(); break;
        case HP_SCREEN_SCREENSAVER:  return;      /* panel is powered down */
        case HP_SCREEN_SHOW:
            hp_gfx_xbm(0, 0, HP_DISP_W, HP_DISP_H, hp_show_frame(), HP_INK_ON);
            hp_disp_flush(hp_gfx_fb());
            return;                               /* no toasts over it */
    }

    if (s_toast_until && to_ms_since_boot(get_absolute_time()) < s_toast_until) {
        draw_toast();
    }

    hp_disp_flush(hp_gfx_fb());
}

/* ------------------------------------------------------------------ */
/* Interaction                                                         */
/* ------------------------------------------------------------------ */

static void scroll_into_view(int index, int *scroll, int count, int rows) {
    if (index < *scroll) *scroll = index;
    else if (index >= *scroll + rows) *scroll = index - rows + 1;
    if (*scroll > count - rows) *scroll = count - rows;
    if (*scroll < 0) *scroll = 0;
}

static void menu_move(int delta) {
    s_menu_index = (s_menu_index + delta + MI_COUNT) % MI_COUNT;
    scroll_into_view(s_menu_index, &s_menu_scroll, MI_COUNT, 4);
    hp_ui_invalidate();
}

static void open_profile_list(void) {
    s_list_index = hp_profile_active() < 0 ? 0 : hp_profile_active();
    go(HP_SCREEN_PROFILE_LIST);
}

/* Copies one menu value back from before; true if that changed anything. */
static bool menu_restore(menu_id_t id, const hp_settings_t *before) {
    hp_settings_t *cfg = hp_settings();
    hp_settings_t was = *cfg;
    switch (id) {
        case MI_LED_MODE:    cfg->led_mode = before->led_mode; break;
        case MI_LED_BRIGHT:  cfg->led_brightness = before->led_brightness; break;
        case MI_HAPTIC:      cfg->haptic_strength = before->haptic_strength; break;
        case MI_DETENTS:     cfg->haptic_detents = before->haptic_detents; break;
        case MI_CONTRAST:    cfg->contrast = before->contrast; break;
        case MI_SCREENSAVER: cfg->screensaver_sec = before->screensaver_sec; break;
        case MI_FLIP:        cfg->flip = before->flip; break;
        case MI_ENC_INVERT:  cfg->encoder_invert = before->encoder_invert; break;
        default: return false;
    }
    return memcmp(&was, cfg, sizeof was) != 0;
}

static void menu_activate(void) {
    menu_id_t id = (menu_id_t)s_menu_index;

    if (menu_is_editable(id)) {
        if (!s_menu_editing) s_menu_before_edit = *hp_settings();
        s_menu_editing = !s_menu_editing;        /* DONE keeps the new value */
        hp_ui_invalidate();
        return;
    }

    switch (id) {
        case MI_BACK:
            go(HP_SCREEN_PROFILE);
            break;
        case MI_PROFILES:
            open_profile_list();
            break;
        case MI_CALIBRATE: {
            hp_haptic_cmd_t cmd;
            hp_ipc_cmd_get(&cmd);
            cmd.calibrate_seq++;
            hp_ipc_cmd_set(&cmd);
            go(HP_SCREEN_CALIBRATE);
            break;
        }
        case MI_SAVE:
            hp_ui_toast(hp_settings_save() ? "Saved" : "Save failed");
            break;
        case MI_BOOTSEL:
            /* Drops straight into the ROM bootloader so a new .uf2 can be
             * dragged across without touching the BOOTSEL button. */
            hp_ui_toast("USB bootloader");
            render_now();
            sleep_ms(400);
            hp_system_enter_bootloader();
            break;
        case MI_REBOOT:
            hp_settings_save();
            hp_ui_toast("Restarting");
            render_now();
            sleep_ms(400);
            hp_system_reboot();
            break;
        default:
            break;
    }
}

static void select_profile_from_list(void) {
    if (hp_profile_load(s_list_index)) {
        hp_settings_apply();
        hp_ini_copy(hp_settings()->last_profile, HP_PATH_LEN,
                    hp_profile_filename(s_list_index));
        hp_settings_touch();
        go(HP_SCREEN_PROFILE);           /* its name is in the strip: no toast */
    } else {
        hp_ui_toast("Load failed");
    }
}

static void change_profile(int delta) {
    if (hp_profile_count() == 0) return;

    if (delta > 0) hp_profile_next(); else hp_profile_prev();
    hp_settings_apply();
    hp_ini_copy(hp_settings()->last_profile, HP_PATH_LEN,
                hp_profile_filename(hp_profile_active()));
    hp_settings_touch();
    hp_ui_invalidate();
}

void hp_ui_button(int index, hp_btn_event_t event) {
    hp_ui_notify_activity();

    if (index < 0 || index >= HP_BTN_COUNT) return;

    /* Any key ends a show, and does nothing else. */
    if (s_screen == HP_SCREEN_SHOW) {
        if (event == HP_BTN_DOWN) {
            s_swallow[index] = true;
            hp_show_stop();
        }
        return;
    }
    if (s_swallow[index]) {
        if (event == HP_BTN_UP) s_swallow[index] = false;
        return;
    }

    /* Any key leaves the calibration screen. */
    if (s_screen == HP_SCREEN_CALIBRATE && event == HP_BTN_DOWN) {
        go(HP_SCREEN_MENU);
        return;
    }

    const bool is_nav = (index == HP_BTN_NEXT || index == HP_BTN_PREV);

    if (is_nav && event == HP_BTN_DOWN) {
        int other = (index == HP_BTN_NEXT) ? HP_BTN_PREV : HP_BTN_NEXT;
        if (hp_input_is_down(other)) {
            /* Both navigation keys together toggle the settings menu. */
            s_combo_used[index] = s_combo_used[other] = true;
            if (s_screen == HP_SCREEN_MENU || s_screen == HP_SCREEN_PROFILE_LIST) {
                go(HP_SCREEN_PROFILE);
            } else {
                s_menu_index = 0;
                s_menu_scroll = 0;
                go(HP_SCREEN_MENU);
            }
        }
        return;
    }

    /* Holding NEXT or PREV alone opens the profile list, as v1 did. */
    if (is_nav && event == HP_BTN_LONG) {
        int other = (index == HP_BTN_NEXT) ? HP_BTN_PREV : HP_BTN_NEXT;
        if (s_screen == HP_SCREEN_PROFILE && !s_combo_used[index] &&
            !hp_input_is_down(other) && hp_profile_count() > 0) {
            s_combo_used[index] = true;             /* its release is not a step */
            open_profile_list();
        }
        return;
    }

    if (is_nav && event == HP_BTN_UP) {
        if (s_combo_used[index]) { s_combo_used[index] = false; return; }

        int delta = (index == HP_BTN_NEXT) ? 1 : -1;
        switch (s_screen) {
            case HP_SCREEN_MENU:
                if (s_menu_editing) menu_adjust((menu_id_t)s_menu_index, delta);
                else menu_move(delta);
                break;
            case HP_SCREEN_PROFILE_LIST:
                select_profile_from_list();      /* the wheel moves; NEXT/PREV pick */
                break;
            default:
                change_profile(delta);
                break;
        }
        return;
    }

    /* Auto-repeat only makes sense while navigating a list. */
    if (is_nav && event == HP_BTN_REPEAT) {
        if (s_screen == HP_SCREEN_MENU && !s_menu_editing) menu_move(index == HP_BTN_NEXT ? 1 : -1);
        else if (s_screen == HP_SCREEN_MENU) menu_adjust((menu_id_t)s_menu_index, index == HP_BTN_NEXT ? 1 : -1);
        return;
    }

    /* Macro keys. */
    if (index >= HP_MACRO_COUNT) return;

    if (s_screen == HP_SCREEN_MENU) {
        if (event != HP_BTN_DOWN) return;
        if (index == 2) {
            menu_activate();                     /* SELECT / EDIT / DONE */
        } else if (index == 1 && s_menu_editing) {
            /* CANCEL puts back only the value being edited: anything else
             * may have changed meanwhile, from USB or a profile switch. */
            if (menu_restore((menu_id_t)s_menu_index, &s_menu_before_edit)) {
                hp_settings_apply();
                hp_settings_touch();
            }
            s_menu_editing = false;
            hp_ui_invalidate();
        } else if (index == 1) {
            go(HP_SCREEN_PROFILE);               /* BACK */
        }
        return;
    }
    if (s_screen == HP_SCREEN_PROFILE_LIST) {
        if (event == HP_BTN_DOWN && index == 0) select_profile_from_list();
        else if (event == HP_BTN_DOWN && index == 1) go(HP_SCREEN_MENU);
        return;
    }

    if (s_screen == HP_SCREEN_PROFILE) {
        if (event == HP_BTN_DOWN) {
            hp_macro_start(index);
            hp_ui_invalidate();          /* show the key as pressed */
        } else if (event == HP_BTN_UP) {
            hp_ui_invalidate();
        }
    }
}

bool hp_ui_wheel(int8_t dir) {
    hp_ui_notify_activity();

    switch (s_screen) {
        case HP_SCREEN_MENU:
            if (s_menu_editing) menu_adjust((menu_id_t)s_menu_index, dir);
            else menu_move(dir);
            return true;

        case HP_SCREEN_PROFILE_LIST: {
            /* Stops at either end, as v1 did, rather than wrapping. */
            int n = s_list_index + dir;
            if (n >= 0 && n < hp_profile_count() && n != s_list_index) {
                s_list_index = n;
                hp_ui_invalidate();
            }
            return true;
        }

        case HP_SCREEN_CALIBRATE:
            return true;         /* swallowed: turning it is the test */

        case HP_SCREEN_SHOW:
            hp_show_stop();
            return true;         /* ends the show and scrolls nothing */

        default:
            return false;        /* falls through to HID */
    }
}

/* ------------------------------------------------------------------ */

void hp_ui_init(void) {
    hp_ui_notify_activity();
    go(HP_SCREEN_BOOT);
}

void hp_ui_task(void) {
    hp_disp_task();

    uint32_t now = to_ms_since_boot(get_absolute_time());

    if (s_toast_until && now >= s_toast_until) {
        s_toast_until = 0;
        s_dirty = true;
    }

    uint16_t saver = hp_settings()->screensaver_sec;
    if (saver && s_screen != HP_SCREEN_SCREENSAVER && s_screen != HP_SCREEN_SHOW &&
        (now - s_last_activity_ms) / 1000u >= saver) {
        enter_screensaver();
    }

    /* The calibration screen shows live motor telemetry, so it redraws on a
     * timer; everything else only when something actually changed. */
    bool periodic = (s_screen == HP_SCREEN_CALIBRATE) &&
                    (now - s_last_draw_ms >= REDRAW_INTERVAL_MS);

    if ((s_dirty || periodic) && !hp_disp_busy()) {
        s_dirty = false;
        s_last_draw_ms = now;
        render();
    }
}
