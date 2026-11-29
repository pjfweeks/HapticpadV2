#include "sound.h"

#include <stdlib.h>
#include <strings.h>

#include "haptics.h"
#include "ipc.h"
#include "settings.h"

#include "pico/stdlib.h"

/* 100 % volume: the TONE ceiling, just inside the PWM's linear range. */
#define FULL_SCALE_V 2.8f

typedef struct { float hz; uint16_t ms; uint16_t gap_ms; } note_t;

/* Equal temperament, A4 = 440 Hz.  With the case screwed down the prototype
 * plays C2..B6 audibly, with only slight rattle in a few spots. */
#define C3  130.81f
#define G3  196.00f
#define C4  261.63f
#define E4  329.63f
#define G4  392.00f
#define A4  440.00f
#define B4  493.88f
#define C5  523.25f
#define D5  587.33f
#define E5  659.26f
#define F5  698.46f
#define G5  783.99f
#define A5  880.00f
#define B5  987.77f
#define C6 1046.50f
#define D6 1174.66f
#define E6 1318.51f

/* Notes are 90 ms and up: much shorter and they sound faint, because the
 * ear integrates loudness over roughly 200 ms.  Each chime lasts about one
 * second; the last note is the long one, so it ends on a resolved sound. */

/* 1  Rise: C major arpeggio up to the octave. */
static const note_t k_boot1[]  = { { C5, 150, 20 }, { E5, 150, 20 }, { G5, 150, 20 }, { C6, 450, 0 } };
/* 2  Bloom: a slow open fourth into a held third. */
static const note_t k_boot2[]  = { { G4, 200, 20 }, { C5, 200, 20 }, { E5, 560, 0 } };
/* 3  Ding-dong: a falling major third, like a doorbell. */
static const note_t k_boot3[]  = { { E5, 380, 40 }, { C5, 580, 0 } };
/* 4  Herald: three quick pickups and a landing a fourth up. */
static const note_t k_boot4[]  = { { G4, 100, 40 }, { G4, 100, 40 }, { G4, 100, 40 }, { C5, 580, 0 } };
/* 5  Sparkle: a fast pentatonic run up to C6. */
static const note_t k_boot5[]  = { { C5, 90, 10 }, { D5, 90, 10 }, { E5, 90, 10 }, { G5, 90, 10 },
                                   { A5, 90, 10 }, { C6, 420, 0 } };
/* 6  Wake: climbs from the bottom of the range, octaves and fifths. */
static const note_t k_boot6[]  = { { C3, 130, 10 }, { G3, 130, 10 }, { C4, 130, 10 }, { G4, 130, 10 },
                                   { C5, 450, 0 } };
/* 7  Dusk: A minor arpeggio, a softer mood. */
static const note_t k_boot7[]  = { { A4, 150, 20 }, { C5, 150, 20 }, { E5, 150, 20 }, { A5, 480, 0 } };
/* 8  Bounce: dips down a fourth, then springs up. */
static const note_t k_boot8[]  = { { C5, 120, 20 }, { G4, 120, 20 }, { C5, 120, 20 }, { E5, 120, 20 },
                                   { G5, 420, 0 } };
/* 9  Answer: a short question that resolves upwards. */
static const note_t k_boot9[]  = { { E5, 160, 30 }, { D5, 160, 30 }, { G5, 600, 0 } };
/* 10 Shimmer: Cmaj7 climbing to a bright high E. */
static const note_t k_boot10[] = { { C5, 120, 10 }, { E5, 120, 10 }, { G5, 120, 10 }, { B5, 120, 10 },
                                   { E6, 460, 0 } };

/* Profile changes: a short blip up or down. */
static const note_t k_next[]   = { { C5, 110, 10 }, { G5, 200, 0 } };
static const note_t k_prev[]   = { { G5, 110, 10 }, { C5, 200, 0 } };

#define N(a) a, (uint8_t)(sizeof a / sizeof a[0])
typedef struct { const char *name; const note_t *notes; uint8_t count; } chime_t;

static const chime_t k_boot_chimes[HP_BOOT_CHIME_COUNT] = {
    { "rise",    N(k_boot1) }, { "bloom",   N(k_boot2) }, { "dingdong", N(k_boot3) },
    { "herald",  N(k_boot4) }, { "sparkle", N(k_boot5) }, { "wake",     N(k_boot6) },
    { "dusk",    N(k_boot7) }, { "bounce",  N(k_boot8) }, { "answer",   N(k_boot9) },
    { "shimmer", N(k_boot10) },
};
static const chime_t k_next_chime = { "next", N(k_next) };
static const chime_t k_prev_chime = { "prev", N(k_prev) };

static const note_t *s_notes;
static uint8_t  s_count, s_index;
static float    s_volts;
static absolute_time_t s_next;
static bool     s_boot_played;

static const chime_t *boot_chime(void) {
    uint8_t n = hp_settings()->boot_chime;
    if (n < 1 || n > HP_BOOT_CHIME_COUNT) n = 6;     /* wake */
    return &k_boot_chimes[n - 1];
}

static const chime_t *chime_for(hp_sound_t id) {
    switch (id) {
        case HP_SOUND_BOOT:         return boot_chime();
        case HP_SOUND_PROFILE_NEXT: return &k_next_chime;
        case HP_SOUND_PROFILE_PREV: return &k_prev_chime;
        default:                    return NULL;
    }
}

static void start(const chime_t *c, float pct) {
    if (!c || pct <= 0.0f) return;
    if (pct > 100.0f) pct = 100.0f;
    s_notes = c->notes;
    s_count = c->count;
    s_index = 0;
    s_volts = FULL_SCALE_V * pct / 100.0f;
    s_next  = get_absolute_time();
}

void hp_sound_play(hp_sound_t id) { start(chime_for(id), (float)hp_settings()->sound_volume); }

const char *hp_sound_boot_chime_name(int n) {
    return (n >= 1 && n <= HP_BOOT_CHIME_COUNT) ? k_boot_chimes[n - 1].name : NULL;
}

bool hp_sound_preview(const char *name, float pct) {
    const chime_t *c = NULL;
    if      (!strcasecmp(name, "boot")) c = boot_chime();
    else if (!strcasecmp(name, "next")) c = &k_next_chime;
    else if (!strcasecmp(name, "prev")) c = &k_prev_chime;
    else if (!strncasecmp(name, "boot", 4) && name[4]) {
        char *end;
        long n = strtol(name + 4, &end, 10);
        if (!*end && n >= 1 && n <= HP_BOOT_CHIME_COUNT) c = &k_boot_chimes[n - 1];
    }
    if (!c) {
        for (int i = 0; i < HP_BOOT_CHIME_COUNT; i++)
            if (!strcasecmp(name, k_boot_chimes[i].name)) { c = &k_boot_chimes[i]; break; }
    }
    if (!c) return false;
    start(c, pct);
    return true;
}

void hp_sound_task(void) {
    /* The boot chime waits for FOC alignment: before that core 1 isn't
     * running the loop that plays tones. */
    if (!s_boot_played) {
        hp_haptic_state_t st;
        hp_ipc_state_get(&st);
        if (st.ready) { s_boot_played = true; hp_sound_play(HP_SOUND_BOOT); }
    }

    if (!s_notes || absolute_time_diff_us(get_absolute_time(), s_next) > 0) return;
    if (s_index >= s_count) { s_notes = NULL; return; }

    const note_t *n = &s_notes[s_index++];
    hp_haptics_tone(n->hz, s_volts, n->ms);
    s_next = make_timeout_time_ms(n->ms + n->gap_ms);
}
