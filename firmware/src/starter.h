/* starter.h - the starter set built into the firmware.
 *
 * The repo's sd-card/ folder (profiles, icons, config.txt) packed into the
 * image at build time by cmake/embed_starter.cmake.  storage.c unpacks it
 * into flash on a first boot with no card, and on FACTORY.
 */
#ifndef HP_STARTER_H
#define HP_STARTER_H

#include <stdint.h>

typedef struct {
    const char    *path;      /* e.g. "/profiles/excel.txt" */
    const uint8_t *data;
    uint32_t       len;
} hp_starter_file_t;

extern const hp_starter_file_t hp_starter_files[];
extern const int hp_starter_count;

#endif /* HP_STARTER_H */
