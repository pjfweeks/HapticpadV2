#include "show.h"

#include <stdio.h>
#include <string.h>

#include "haptics.h"
#include "log.h"
#include "storage.h"
#include "ui.h"

#include "pico/stdlib.h"

#define TAG "show"

/* Same full scale as the chimes: 100 % is 2.8 V, the clean ceiling. */
#define FULL_SCALE_V 2.8f
/* Each note sounds for this share of its slot, so repeated notes stay
 * distinct. */
#define ARTICULATION 0.9f

typedef struct { uint16_t hz, ms; } note_t;

static uint8_t  s_frames[HP_SHOW_MAX_FRAMES][HP_SHOW_FRAME_BYTES];
static uint16_t s_delay[HP_SHOW_MAX_FRAMES];
static int      s_frame_count;
static note_t   s_notes[HP_SHOW_MAX_NOTES];
static int      s_note_count;

static bool     s_running;
static int      s_frame;
static int      s_note;
static float    s_volts;
static absolute_time_t s_end, s_next_frame, s_next_note;

static uint16_t u16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }

static bool load(const char *dir, const char **why) {
    /* The header is small; the scratch buffer also holds the tune. */
    static uint8_t buf[8 + HP_SHOW_MAX_NOTES * 4];
    char path[48];
    size_t len;

    snprintf(path, sizeof path, "%s/anim.bin", dir);
    if (!hp_storage_read(path, buf, sizeof buf, &len) || len < 12 || memcmp(buf, "HPAN", 4) || buf[4] != 1) {
        *why = "no animation (anim.bin missing or not HPAN v1)";
        return false;
    }
    int n = buf[5];
    if (n < 1 || n > HP_SHOW_MAX_FRAMES || len < 12u + 2u * (size_t)n) {
        *why = "animation needs 1..16 frames";
        return false;
    }
    for (int i = 0; i < n; i++) {
        uint16_t d = u16(&buf[12 + 2 * i]);
        s_delay[i] = d < 20 ? 20 : d;
    }
    for (int i = 0; i < n; i++) {
        snprintf(path, sizeof path, "%s/f%d.bin", dir, i);
        if (!hp_storage_read(path, s_frames[i], HP_SHOW_FRAME_BYTES, &len) || len != HP_SHOW_FRAME_BYTES) {
            *why = "a frame file is missing or not 1024 bytes";
            return false;
        }
    }
    s_frame_count = n;

    /* The tune is optional: an animation can play silently. */
    s_note_count = 0;
    snprintf(path, sizeof path, "%s/tune.bin", dir);
    if (hp_storage_exists(path) && hp_storage_read(path, buf, sizeof buf, &len) &&
        len >= 8 && !memcmp(buf, "HPTU", 4)) {
        int count = u16(&buf[4]);
        if (count > HP_SHOW_MAX_NOTES) count = HP_SHOW_MAX_NOTES;
        if (len < 8u + 4u * (size_t)count) count = (int)((len - 8) / 4);
        for (int i = 0; i < count; i++) {
            s_notes[i].hz = u16(&buf[8 + 4 * i]);
            s_notes[i].ms = u16(&buf[10 + 4 * i]);
        }
        s_note_count = count;
    }
    return true;
}

bool hp_show_start(const char *dir, float volume_pct, uint32_t seconds, const char **why) {
    static const char *dummy;
    if (!why) why = &dummy;
    if (s_running) hp_show_stop();
    if (seconds < 1 || seconds > 600) { *why = "seconds 1..600"; return false; }
    if (!load(dir, why)) return false;

    if (volume_pct < 0.0f) volume_pct = 0.0f;
    if (volume_pct > 100.0f) volume_pct = 100.0f;
    s_volts = FULL_SCALE_V * volume_pct / 100.0f;

    absolute_time_t now = get_absolute_time();
    s_end        = delayed_by_ms(now, seconds * 1000u);
    s_frame      = 0;
    s_note       = 0;
    s_next_frame = delayed_by_ms(now, s_delay[0]);
    s_next_note  = now;
    s_running    = true;

    hp_ui_show_begin();
    HP_LOGI(TAG, "%s: %d frames, %d notes, %lu s", dir, s_frame_count, s_note_count, (unsigned long)seconds);
    return true;
}

void hp_show_stop(void) {
    if (!s_running) return;
    s_running = false;
    hp_haptics_tone(0.0f, 0.0f, 0);
    hp_ui_show_end();
}

bool hp_show_running(void) { return s_running; }
const uint8_t *hp_show_frame(void) { return s_frames[s_frame]; }
int hp_show_frame_count(void) { return s_frame_count; }
int hp_show_note_count(void) { return s_note_count; }

void hp_show_task(void) {
    if (!s_running) return;
    absolute_time_t now = get_absolute_time();

    if (absolute_time_diff_us(s_end, now) >= 0) { hp_show_stop(); return; }

    if (absolute_time_diff_us(s_next_frame, now) >= 0) {
        s_frame = (s_frame + 1) % s_frame_count;
        /* From the scheduled time, not from now, so the animation keeps its
         * pace even when a redraw is late. */
        s_next_frame = delayed_by_ms(s_next_frame, s_delay[s_frame]);
        hp_ui_invalidate();
    }

    if (s_note_count && absolute_time_diff_us(s_next_note, now) >= 0) {
        const note_t *n = &s_notes[s_note];
        uint32_t sound_ms = (uint32_t)(n->ms * ARTICULATION);
        /* Above 2 V the firmware allows 1 s per tone. */
        if (s_volts > 2.0f && sound_ms > 1000) sound_ms = 1000;
        if (n->hz >= 20 && n->hz <= 2000 && s_volts > 0.0f && sound_ms > 0) {
            hp_haptics_tone((float)n->hz, s_volts, sound_ms);
        }
        s_next_note = delayed_by_ms(s_next_note, n->ms ? n->ms : 1);
        s_note = (s_note + 1) % s_note_count;      /* the tune loops too */
    }
}
