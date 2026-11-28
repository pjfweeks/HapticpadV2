/* haptics.h - the core 1 side of the device.
 *
 * Core 1 does one thing: run the field-oriented control loop and make the
 * wheel feel like something.  It never touches USB, the SD card, the display
 * or the heap, so nothing the application does can stutter the motor - which
 * was the structural problem with the previous firmware.
 */
#ifndef HP_HAPTICS_H
#define HP_HAPTICS_H

#ifdef __cplusplus
extern "C" {
#endif

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* Launches core 1.  Call once, from core 0, after hp_ipc_init(). */
void hp_haptics_start(void);

/* Tuning aids for the serial TUNE and SCOPE commands (core 0 side).
 * Tune values are not saved: a reboot restores the built-in defaults. */
bool        hp_haptics_tune_set(const char *name, float value);
int         hp_haptics_tune_count(void);
const char *hp_haptics_tune_get(int index, float *value);

#define HP_SCOPE_SAMPLES 512   /* 8 bytes each: count i32, vel cRad/s i16, vq mV i16 */
bool        hp_haptics_scope_arm(uint32_t rate_hz);      /* 100..4000 Hz      */
const void *hp_haptics_scope_data(size_t *len);          /* NULL until filled */

#ifdef __cplusplus
}
#endif

#endif /* HP_HAPTICS_H */
