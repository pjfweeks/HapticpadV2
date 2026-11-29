/* sound.h - short chimes played through the motor (experimental).
 *
 * Core 0 sequences the notes; each one is a hp_haptics_tone() request that
 * core 1 adds to the q-axis voltage.  Volume comes from the sound_volume
 * setting, 0 (silent, the default) to 100.
 *
 * With the case screwed down the prototype plays C2..B6 audibly, so the
 * chimes range freely across the middle of that.
 */
#ifndef HP_SOUND_H
#define HP_SOUND_H

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    HP_SOUND_BOOT = 0,     /* played once, when the motor is first ready */
    HP_SOUND_PROFILE_NEXT,
    HP_SOUND_PROFILE_PREV,
    HP_SOUND_COUNT
} hp_sound_t;

#define HP_BOOT_CHIME_COUNT 10

/* Starts a chime, replacing any that is playing.  No-op at volume 0.  The
 * boot sound is whichever of the ten the boot_chime setting picks. */
void hp_sound_play(hp_sound_t id);

/* Plays a chime by name at volume_pct whatever sound_volume is, for the
 * TONE CHIME preview: boot (the selected one), boot1..boot10 or a chime's
 * own name (rise, bloom, ...), next, prev.  False if the name is unknown. */
bool hp_sound_preview(const char *name, float volume_pct);

/* Name of boot chime n, 1..HP_BOOT_CHIME_COUNT; NULL outside that. */
const char *hp_sound_boot_chime_name(int n);

/* Call from the main loop. */
void hp_sound_task(void);

#ifdef __cplusplus
}
#endif

#endif /* HP_SOUND_H */
