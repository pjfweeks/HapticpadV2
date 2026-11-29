/* show.h - a full-screen animation with a tune through the motor.
 *
 * The configurator's "Kitty mode" writes a folder to the card and sends
 * SHOW <dir>.  The pad then loops the animation and the tune until the time
 * is up, a key is pressed or the wheel is turned.
 *
 * The folder holds, all little-endian:
 *   anim.bin   "HPAN", version 1, frame count, 2 reserved bytes, a 32-bit
 *              checksum the configurator uses to skip re-uploading, then a
 *              16-bit delay in ms per frame
 *   f0.bin ..  one file per frame: 128x64 XBM, 1024 bytes, the same bit
 *              order as the .bin icons
 *   tune.bin   optional: "HPTU", 16-bit note count, 2 reserved bytes, then
 *              per note a 16-bit frequency in Hz (0 for a rest) and a 16-bit
 *              length in ms
 */
#ifndef HP_SHOW_H
#define HP_SHOW_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define HP_SHOW_MAX_FRAMES 16
#define HP_SHOW_MAX_NOTES  1000
#define HP_SHOW_FRAME_BYTES 1024

/* Loads the folder and starts.  volume_pct 0 plays it silently.  On failure
 * returns false with a reason in *why. */
bool hp_show_start(const char *dir, float volume_pct, uint32_t seconds, const char **why);

/* Stops and goes back to the screen that was showing before. */
void hp_show_stop(void);

bool hp_show_running(void);

/* The frame to draw now, HP_SHOW_FRAME_BYTES of XBM. */
const uint8_t *hp_show_frame(void);

/* Counts from the last successful start, for the SHOW reply. */
int hp_show_frame_count(void);
int hp_show_note_count(void);

/* Call from the main loop. */
void hp_show_task(void);

#ifdef __cplusplus
}
#endif

#endif /* HP_SHOW_H */
