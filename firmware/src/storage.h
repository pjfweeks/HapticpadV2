/* storage.h - the pad's files: profiles, icons, settings.
 *
 * They live in a littlefs filesystem in the on-board flash, 1 MB in, which
 * needs the 16 MB RP2040-Plus.  littlefs survives power loss mid-write: a
 * file is either its old or its new contents, never half of each.  Reads
 * are bounded and never allocate.
 *
 * Paths are matched without regard to case when the exact spelling is not
 * there, as they were on the FAT card: profiles name icons however their
 * authors typed them.
 *
 * The microSD card is optional.  When one is fitted it is mounted too, for
 * importing and exporting files; nothing else reads it.
 *
 * The first boot on blank flash fills it: from the card if one is fitted,
 * otherwise from the starter set built into the firmware (starter.h).
 */
#ifndef HP_STORAGE_H
#define HP_STORAGE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Largest config or profile file we will read in one go.  Profiles are a few
 * hundred bytes; this leaves generous headroom without eating RAM we need for
 * the framebuffer and icon cache. */
#define HP_FILE_BUF_BYTES 4096

typedef struct {
    char     name[64];
    uint32_t size;
    bool     is_dir;
} hp_dirent_t;

/* Return false to stop the walk. */
typedef bool (*hp_dir_cb)(const hp_dirent_t *entry, void *ctx);

bool hp_storage_init(void);
bool hp_storage_ready(void);
/* Re-mounts the flash filesystem and re-detects the card; RESCAN. */
bool hp_storage_remount(void);
const char *hp_storage_last_error(void);

bool hp_storage_read(const char *path, void *buf, size_t buf_size, size_t *out_len);
bool hp_storage_write(const char *path, const void *data, size_t len);
bool hp_storage_append_line(const char *path, const char *line);
bool hp_storage_exists(const char *path);
bool hp_storage_delete(const char *path);
bool hp_storage_mkdir(const char *path);
bool hp_storage_list(const char *dir, hp_dir_cb cb, void *ctx);

/* Free/total bytes of the flash filesystem, for INFO. */
bool hp_storage_stat_fs(uint64_t *free_bytes, uint64_t *total_bytes);

/* Size of the flash chip in bytes, read from its ID at start-up. */
uint32_t hp_storage_flash_chip_bytes(void);

/* The optional card. */
bool hp_storage_card_ready(void);
bool hp_storage_card_stat(uint64_t *free_bytes, uint64_t *total_bytes);
bool hp_storage_card_read(const char *path, void *buf, size_t buf_size, size_t *out_len);
bool hp_storage_card_list(const char *dir, hp_dir_cb cb, void *ctx);

/* Whole-filesystem copies.  Each returns the number of files copied, or -1
 * with hp_storage_last_error() saying why.  Files already at the
 * destination are replaced; files only at the destination are left alone.
 * The caller reloads settings and profiles after import and factory. */
int hp_storage_import(void);      /* card -> flash */
int hp_storage_export(void);      /* flash -> card */
int hp_storage_factory(void);     /* erase flash, unpack the starter set */

/* Files or folders the last import or export could not copy.  When it is
 * not 0, hp_storage_last_error() says how many were copied and failed. */
int hp_storage_copy_failed(void);

/* How the flash was filled on this boot: "existing", "card", "starter". */
const char *hp_storage_first_boot(void);

#ifdef __cplusplus
}
#endif

#endif /* HP_STORAGE_H */
