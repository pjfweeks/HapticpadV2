#include "storage.h"

#include <stdio.h>
#include <string.h>
#include <strings.h>

#include "board.h"
#include "log.h"
#include "starter.h"

#include "hardware/flash.h"
#include "hardware/sync.h"
#include "pico/flash.h"
#include "pico/multicore.h"
#include "pico/stdlib.h"

#include "ff.h"
#include "lfs.h"
#include "tf_card.h"

#define TAG "fs"

/* --- layout ---------------------------------------------------------- */

/* The program gets the first megabyte (CMake refuses a larger image); the
 * filesystem takes the rest of the 16 MB chip. */
#define FS_OFFSET   (1024u * 1024u)
#define FS_BYTES    (PICO_FLASH_SIZE_BYTES - FS_OFFSET)
#define FS_BLOCK    FLASH_SECTOR_SIZE                  /* 4 KB erase unit */
#define FS_BLOCKS   (FS_BYTES / FS_BLOCK)
#define FS_PROG     FLASH_PAGE_SIZE                    /* 256 B program unit */
#define FS_CACHE    FS_PROG
#define FS_LOOKAHEAD 64                                /* bytes: 512 blocks a scan */

extern char __flash_binary_end;                        /* from the SDK linker script */

static lfs_t    s_lfs;
static bool     s_mounted;
static char     s_error[96] = "not initialised";
static uint32_t s_chip_bytes;

static FATFS    s_card_fs;
static bool     s_card;
static bool     s_fresh;                       /* formatted on this boot */
static const char *s_first_boot = "existing";

static void set_error(const char *what, int err) {
    snprintf(s_error, sizeof s_error, "%s: littlefs error %d", what, err);
    HP_LOGE(TAG, "%s", s_error);
}

/* --- flash access ---------------------------------------------------- */

/* While flash is erased or programmed nothing may run from it, so core 1 is
 * parked in RAM (it opts in with flash_safe_execute_core_init at start-up)
 * and interrupts here are off.  Before core 1 has started there is nobody to
 * park, and the SDK refuses: interrupts off is then enough. */
static int flash_op(void (*fn)(void *), void *arg) {
    if (multicore_lockout_victim_is_initialized(1)) {
        return flash_safe_execute(fn, arg, 1000) == PICO_OK ? 0 : LFS_ERR_IO;
    }
    uint32_t irq = save_and_disable_interrupts();
    fn(arg);
    restore_interrupts(irq);
    return 0;
}

typedef struct { uint32_t offs; const void *data; size_t len; } flash_req_t;

static void do_erase(void *arg) {
    const flash_req_t *r = arg;
    flash_range_erase(r->offs, r->len);
}

static void do_program(void *arg) {
    const flash_req_t *r = arg;
    flash_range_program(r->offs, r->data, r->len);
}

static void do_read_id(void *arg) {
    uint8_t *rx = arg;
    uint8_t tx[4] = { 0x9F, 0, 0, 0 };                 /* JEDEC: maker, type, capacity */
    flash_do_cmd(tx, rx, 4);
}

static int lfs_read_cb(const struct lfs_config *c, lfs_block_t block, lfs_off_t off,
                       void *buffer, lfs_size_t size) {
    /* Reads come straight from the memory-mapped flash: no pause at all.
     * The SDK flushes the XIP cache after every erase and program. */
    memcpy(buffer, (const void *)(XIP_BASE + FS_OFFSET + block * FS_BLOCK + off), size);
    return 0;
}

static int lfs_prog_cb(const struct lfs_config *c, lfs_block_t block, lfs_off_t off,
                       const void *buffer, lfs_size_t size) {
    flash_req_t r = { FS_OFFSET + block * FS_BLOCK + off, buffer, size };
    return flash_op(do_program, &r);
}

static int lfs_erase_cb(const struct lfs_config *c, lfs_block_t block) {
    /* One sector a call: USB, the display and the LEDs run between them. */
    flash_req_t r = { FS_OFFSET + block * FS_BLOCK, NULL, FS_BLOCK };
    return flash_op(do_erase, &r);
}

static int lfs_sync_cb(const struct lfs_config *c) { return 0; }

static uint8_t s_read_buf[FS_CACHE];
static uint8_t s_prog_buf[FS_CACHE];
static uint8_t s_lookahead_buf[FS_LOOKAHEAD] __attribute__((aligned(4)));
static uint8_t s_file_buf[FS_CACHE];                   /* one file open at a time */

static const struct lfs_config s_cfg = {
    .read  = lfs_read_cb,
    .prog  = lfs_prog_cb,
    .erase = lfs_erase_cb,
    .sync  = lfs_sync_cb,
    .read_size      = 1,
    .prog_size      = FS_PROG,
    .block_size     = FS_BLOCK,
    .block_count    = FS_BLOCKS,
    .block_cycles   = 500,
    .cache_size     = FS_CACHE,
    .lookahead_size = FS_LOOKAHEAD,
    .read_buffer      = s_read_buf,
    .prog_buffer      = s_prog_buf,
    .lookahead_buffer = s_lookahead_buf,
};

static const struct lfs_file_config s_file_cfg = { .buffer = s_file_buf };

/* --- mounting -------------------------------------------------------- */

static bool chip_ok(void) {
    uint8_t rx[4] = { 0 };
    flash_op(do_read_id, rx);
    s_chip_bytes = (rx[3] >= 16 && rx[3] <= 30) ? (1u << rx[3]) : 0;
    HP_LOGI(TAG, "flash chip %02X %02X %02X: %lu MB", rx[1], rx[2], rx[3],
            (unsigned long)(s_chip_bytes >> 20));

    /* On a smaller chip an address past its end wraps round to the start:
     * a write to the filesystem would land on the firmware. */
    if (s_chip_bytes < PICO_FLASH_SIZE_BYTES) {
        snprintf(s_error, sizeof s_error, "flash is %lu MB; the 16 MB board is required",
                 (unsigned long)(s_chip_bytes >> 20));
        HP_LOGE(TAG, "%s - not using flash", s_error);
        return false;
    }
    if ((uintptr_t)&__flash_binary_end - XIP_BASE > FS_OFFSET) {
        snprintf(s_error, sizeof s_error, "firmware overlaps the filesystem");
        HP_LOGE(TAG, "%s", s_error);
        return false;
    }
    return true;
}

static bool mount_flash(void) {
    int err = lfs_mount(&s_lfs, &s_cfg);
    if (err) {
        /* Blank flash, the first time: make the filesystem. */
        HP_LOGW(TAG, "no filesystem in flash (%d) - formatting %u KB", err,
                (unsigned)(FS_BYTES / 1024));
        err = lfs_format(&s_lfs, &s_cfg);
        if (!err) err = lfs_mount(&s_lfs, &s_cfg);
        s_fresh = !err;
    }
    if (err) { set_error("mount", err); s_mounted = false; return false; }
    s_mounted = true;
    s_error[0] = '\0';
    return true;
}

static bool mount_card(void) {
    pico_fatfs_spi_config_t cfg = {
        HP_SD_SPI, HP_SD_BAUD_INIT, HP_SD_BAUD_RUN,
        HP_SD_MISO, HP_SD_CS, HP_SD_SCK, HP_SD_MOSI,
        true,          /* internal pull-ups on MISO/MOSI */
    };
    pico_fatfs_set_config(&cfg);
    s_card = f_mount(&s_card_fs, "", 1) == FR_OK;
    return s_card;
}

bool hp_storage_init(void) {
    if (mount_card()) HP_LOGI(TAG, "SD card present (used only for import and export)");

    if (!chip_ok() || !mount_flash()) return false;

    /* Blank flash: fill it before anyone reads settings or profiles. */
    if (s_fresh) {
        int n = s_card ? hp_storage_import() : -1;
        if (n > 0) {
            s_first_boot = "card";
            HP_LOGI(TAG, "first boot: copied %d files from the card", n);
        } else {
            n = hp_storage_factory();
            s_first_boot = "starter";
            HP_LOGI(TAG, "first boot: unpacked %d starter files", n);
        }
    }

    uint64_t freeb = 0, totalb = 0;
    hp_storage_stat_fs(&freeb, &totalb);
    HP_LOGI(TAG, "flash filesystem mounted, %llu KB free of %llu KB",
            (unsigned long long)(freeb >> 10), (unsigned long long)(totalb >> 10));
    return true;
}

bool hp_storage_ready(void) { return s_mounted; }
const char *hp_storage_last_error(void) { return s_error; }
uint32_t hp_storage_flash_chip_bytes(void) { return s_chip_bytes; }

bool hp_storage_remount(void) {
    if (s_card) f_unmount("");
    s_card = false;
    mount_card();
    if (!s_mounted) return chip_ok() && mount_flash();
    lfs_unmount(&s_lfs);
    s_mounted = false;
    return mount_flash();
}

/* --- paths ----------------------------------------------------------- */

/* Finds `path` as spelled or, failing that, with any capitalisation, and
 * writes the spelling on flash to `out`.  False if neither exists. */
static bool resolve(const char *path, char *out, size_t out_size) {
    /* Static: refilled after the recursion below returns, never read across
     * it, and 264 bytes a level is too much for core 0's 4 KB stack. */
    static struct lfs_info info;
    if (lfs_stat(&s_lfs, path, &info) == 0) {
        snprintf(out, out_size, "%s", path);
        return true;
    }

    const char *slash = strrchr(path, '/');
    const char *name  = slash ? slash + 1 : path;
    char dir[HP_PATH_LEN];
    size_t dlen = slash ? (size_t)(slash - path) : 0;
    if (dlen >= sizeof dir) return false;
    memcpy(dir, path, dlen);
    dir[dlen] = '\0';

    /* The directory itself may be spelled differently too. */
    char real_dir[HP_PATH_LEN];
    if (dlen == 0) snprintf(real_dir, sizeof real_dir, "/");
    else if (!resolve(dir, real_dir, sizeof real_dir)) return false;

    lfs_dir_t d;
    if (lfs_dir_open(&s_lfs, &d, real_dir) != 0) return false;
    bool found = false;
    while (lfs_dir_read(&s_lfs, &d, &info) > 0) {
        if (!strcasecmp(info.name, name)) {
            int n = snprintf(out, out_size, "%s%s%s", real_dir,
                             strcmp(real_dir, "/") ? "/" : "", info.name);
            found = n > 0 && (size_t)n < out_size;      /* never a cut-short path */
            break;
        }
    }
    lfs_dir_close(&s_lfs, &d);
    return found;
}

/* --- files ----------------------------------------------------------- */

bool hp_storage_read(const char *path, void *buf, size_t buf_size, size_t *out_len) {
    if (out_len) *out_len = 0;
    if (!s_mounted) return false;

    char real[HP_PATH_LEN];
    if (!resolve(path, real, sizeof real)) {
        snprintf(s_error, sizeof s_error, "open %s: not found", path);
        return false;
    }

    lfs_file_t f;
    int err = lfs_file_opencfg(&s_lfs, &f, real, LFS_O_RDONLY, &s_file_cfg);
    if (err) { set_error("open", err); return false; }

    lfs_soff_t size = lfs_file_size(&s_lfs, &f);
    lfs_ssize_t got = lfs_file_read(&s_lfs, &f, buf, (lfs_size_t)buf_size);
    lfs_file_close(&s_lfs, &f);

    if (got < 0) { set_error("read", (int)got); return false; }
    if (size > (lfs_soff_t)buf_size) {
        HP_LOGW(TAG, "%s is %ld bytes but only %u fit - truncated",
                path, (long)size, (unsigned)buf_size);
        snprintf(s_error, sizeof s_error, "%s too large", path);
        return false;
    }

    s_error[0] = '\0';
    if (out_len) *out_len = (size_t)got;
    return true;
}

bool hp_storage_write(const char *path, const void *data, size_t len) {
    if (!s_mounted) return false;

    /* Keep an existing file's spelling, so a different capitalisation
     * replaces it rather than sitting beside it. */
    char real[HP_PATH_LEN];
    if (!resolve(path, real, sizeof real)) snprintf(real, sizeof real, "%s", path);

    /* littlefs commits a file on close: until then the old contents stand,
     * so a power cut mid-save loses only this save. */
    lfs_file_t f;
    int err = lfs_file_opencfg(&s_lfs, &f, real, LFS_O_WRONLY | LFS_O_CREAT | LFS_O_TRUNC,
                               &s_file_cfg);
    if (err) { set_error("open for write", err); return false; }

    lfs_ssize_t wrote = lfs_file_write(&s_lfs, &f, data, (lfs_size_t)len);
    err = lfs_file_close(&s_lfs, &f);
    if (wrote < 0 || (size_t)wrote != len || err) {
        set_error("write", wrote < 0 ? (int)wrote : err);
        return false;
    }

    s_error[0] = '\0';
    HP_LOGD(TAG, "wrote %s (%u bytes)", real, (unsigned)len);
    return true;
}

bool hp_storage_append_line(const char *path, const char *line) {
    if (!s_mounted) return false;
    char real[HP_PATH_LEN];
    if (!resolve(path, real, sizeof real)) snprintf(real, sizeof real, "%s", path);

    lfs_file_t f;
    int err = lfs_file_opencfg(&s_lfs, &f, real, LFS_O_WRONLY | LFS_O_CREAT | LFS_O_APPEND,
                               &s_file_cfg);
    if (err) { set_error("open append", err); return false; }
    lfs_file_write(&s_lfs, &f, line, (lfs_size_t)strlen(line));
    lfs_file_write(&s_lfs, &f, "\n", 1);
    return lfs_file_close(&s_lfs, &f) == 0;
}

bool hp_storage_exists(const char *path) {
    if (!s_mounted) return false;
    char real[HP_PATH_LEN];
    if (!resolve(path, real, sizeof real)) return false;
    s_error[0] = '\0';
    return true;
}

bool hp_storage_delete(const char *path) {
    if (!s_mounted) return false;
    char real[HP_PATH_LEN];
    if (!resolve(path, real, sizeof real)) {
        snprintf(s_error, sizeof s_error, "delete %s: not found", path);
        return false;
    }
    int err = lfs_remove(&s_lfs, real);
    if (err) { set_error("delete", err); return false; }
    return true;
}

bool hp_storage_mkdir(const char *path) {
    if (!s_mounted) return false;
    char real[HP_PATH_LEN];
    if (resolve(path, real, sizeof real)) return true;      /* already there */
    int err = lfs_mkdir(&s_lfs, path);
    if (err && err != LFS_ERR_EXIST) { set_error("mkdir", err); return false; }
    return true;
}

bool hp_storage_list(const char *dir, hp_dir_cb cb, void *ctx) {
    if (!s_mounted) return false;

    char real[HP_PATH_LEN];
    if (!resolve(dir, real, sizeof real)) {
        snprintf(s_error, sizeof s_error, "opendir %s: not found", dir);
        return false;
    }
    lfs_dir_t d;
    int err = lfs_dir_open(&s_lfs, &d, real);
    if (err) { set_error("opendir", err); return false; }

    s_error[0] = '\0';
    hp_dirent_t entry;
    struct lfs_info info;
    while (lfs_dir_read(&s_lfs, &d, &info) > 0) {
        if (info.name[0] == '.') continue;                 /* ".", ".." */
        size_t n = strlen(info.name);
        if (n >= sizeof entry.name) n = sizeof entry.name - 1;
        memcpy(entry.name, info.name, n);
        entry.name[n] = '\0';
        entry.size   = info.type == LFS_TYPE_REG ? (uint32_t)info.size : 0;
        entry.is_dir = info.type == LFS_TYPE_DIR;
        if (!cb(&entry, ctx)) break;
    }
    lfs_dir_close(&s_lfs, &d);
    return true;
}

bool hp_storage_stat_fs(uint64_t *free_bytes, uint64_t *total_bytes) {
    if (!s_mounted) return false;
    lfs_ssize_t used = lfs_fs_size(&s_lfs);
    if (used < 0) return false;
    if (total_bytes) *total_bytes = (uint64_t)FS_BLOCKS * FS_BLOCK;
    if (free_bytes)  *free_bytes  = (uint64_t)(FS_BLOCKS - (uint32_t)used) * FS_BLOCK;
    return true;
}

/* --- the optional card ----------------------------------------------- */

bool hp_storage_card_ready(void) { return s_card; }

bool hp_storage_card_stat(uint64_t *free_bytes, uint64_t *total_bytes) {
    if (!s_card) return false;
    FATFS *fs = NULL;
    DWORD free_clusters = 0;
    if (f_getfree("", &free_clusters, &fs) != FR_OK) return false;
    uint64_t cluster_bytes = (uint64_t)fs->csize * 512u;
    if (free_bytes)  *free_bytes  = (uint64_t)free_clusters * cluster_bytes;
    if (total_bytes) *total_bytes = (uint64_t)(fs->n_fatent - 2) * cluster_bytes;
    return true;
}

/* --- copying ---------------------------------------------------------- */

/* Copies go a chunk at a time through one buffer, so file size is never a
 * limit.  Depth is capped: the layout is /profiles/icons at its deepest.
 *
 * Core 0 has a 4 KB stack, directly below core 1's, so the recursion keeps
 * only what each level needs after its child returns - its directory handle
 * and its own path - and everything else is static.  With a FatFs FIL
 * (512-byte buffer) and directory entries on the stack, two levels down
 * overflowed into core 1's stack and crashed the motor loop. */
#define COPY_CHUNK 1024
#define COPY_DEPTH 4

static uint8_t         s_chunk[COPY_CHUNK];
static FIL             s_fil;
static FILINFO         s_fno;
static lfs_file_t      s_lfile;
static struct lfs_info s_info;
static char            s_real[HP_PATH_LEN];
static int             s_copy_failed;   /* files or folders that could not be copied */

static bool join(char *out, size_t size, const char *dir, const char *name) {
    int n = snprintf(out, size, "%s%s%s", dir, strcmp(dir, "/") ? "/" : "", name);
    return n > 0 && (size_t)n < size;
}

static bool card_skip(const FILINFO *fno) {
    /* The debris Windows and macOS leave on removable media, and FatFs's
     * own half-written saves. */
    size_t n = strlen(fno->fname);
    return fno->fname[0] == '.' || (fno->fattrib & (AM_HID | AM_SYS)) ||
           (n > 4 && !strcasecmp(fno->fname + n - 4, ".tmp"));
}

static int card_to_flash(const char *dir, int depth) {
    if (depth > COPY_DEPTH) return 0;
    DIR d;
    if (f_opendir(&d, dir) != FR_OK) { s_copy_failed++; return 0; }
    int count = 0;
    char path[HP_PATH_LEN];
    FRESULT fr;
    while ((fr = f_readdir(&d, &s_fno)) == FR_OK && s_fno.fname[0]) {
        if (card_skip(&s_fno) || !join(path, sizeof path, dir, s_fno.fname)) continue;
        if (s_fno.fattrib & AM_DIR) {
            hp_storage_mkdir(path);
            count += card_to_flash(path, depth + 1);
            continue;
        }
        if (f_open(&s_fil, path, FA_READ) != FR_OK) {
            s_copy_failed++;
            HP_LOGW(TAG, "import: cannot read %s", path);
            continue;
        }
        if (!resolve(path, s_real, sizeof s_real)) snprintf(s_real, sizeof s_real, "%s", path);
        if (lfs_file_opencfg(&s_lfs, &s_lfile, s_real, LFS_O_WRONLY | LFS_O_CREAT | LFS_O_TRUNC,
                             &s_file_cfg) != 0) {
            s_copy_failed++;
            HP_LOGW(TAG, "import: cannot write %s", s_real);
        } else {
            UINT got;
            bool ok = true;
            while (f_read(&s_fil, s_chunk, sizeof s_chunk, &got) == FR_OK && got) {
                if (lfs_file_write(&s_lfs, &s_lfile, s_chunk, got) != (lfs_ssize_t)got) { ok = false; break; }
            }
            if (lfs_file_close(&s_lfs, &s_lfile) == 0 && ok) count++;
            else { s_copy_failed++; HP_LOGW(TAG, "import: %s failed", path); }
        }
        f_close(&s_fil);
    }
    if (fr != FR_OK) s_copy_failed++;               /* the listing itself failed */
    f_closedir(&d);
    return count;
}

static int flash_to_card(const char *dir, int depth) {
    if (depth > COPY_DEPTH) return 0;
    lfs_dir_t d;
    if (lfs_dir_open(&s_lfs, &d, dir) != 0) { s_copy_failed++; return 0; }
    int count = 0;
    char path[HP_PATH_LEN];
    while (lfs_dir_read(&s_lfs, &d, &s_info) > 0) {
        if (s_info.name[0] == '.' || !join(path, sizeof path, dir, s_info.name)) continue;
        if (s_info.type == LFS_TYPE_DIR) {
            f_mkdir(path);                                  /* FR_EXIST is fine */
            count += flash_to_card(path, depth + 1);
            continue;
        }
        if (lfs_file_opencfg(&s_lfs, &s_lfile, path, LFS_O_RDONLY, &s_file_cfg) != 0) {
            s_copy_failed++;
            HP_LOGW(TAG, "export: cannot read %s", path);
            continue;
        }
        if (f_open(&s_fil, path, FA_WRITE | FA_CREATE_ALWAYS) != FR_OK) {
            s_copy_failed++;
            HP_LOGW(TAG, "export: cannot write %s", path);
        } else {
            lfs_ssize_t got;
            UINT wrote;
            bool ok = true;
            while ((got = lfs_file_read(&s_lfs, &s_lfile, s_chunk, sizeof s_chunk)) > 0) {
                if (f_write(&s_fil, s_chunk, (UINT)got, &wrote) != FR_OK || wrote != (UINT)got) { ok = false; break; }
            }
            if (f_close(&s_fil) == FR_OK && ok && got >= 0) count++;
            else { s_copy_failed++; HP_LOGW(TAG, "export: %s failed", path); }
        }
        lfs_file_close(&s_lfs, &s_lfile);
    }
    lfs_dir_close(&s_lfs, &d);
    return count;
}

/* A copy that skipped anything leaves its reason here, so a pulled card is
 * not reported as a successful copy of nothing. */
static void copy_result_error(const char *what, int copied) {
    if (s_copy_failed)
        snprintf(s_error, sizeof s_error, "%s: %d copied, %d failed - is the card still in? (RESCAN)",
                 what, copied, s_copy_failed);
    else
        s_error[0] = '\0';
}

int hp_storage_copy_failed(void) { return s_copy_failed; }

int hp_storage_import(void) {
    if (!s_mounted) return -1;
    if (!s_card) { snprintf(s_error, sizeof s_error, "no SD card"); return -1; }
    s_copy_failed = 0;
    int n = card_to_flash("/", 0);
    HP_LOGI(TAG, "imported %d files from the card, %d failed", n, s_copy_failed);
    copy_result_error("import", n);
    return n;
}

int hp_storage_export(void) {
    if (!s_mounted) return -1;
    if (!s_card) { snprintf(s_error, sizeof s_error, "no SD card"); return -1; }
    s_copy_failed = 0;
    int n = flash_to_card("/", 0);
    HP_LOGI(TAG, "exported %d files to the card, %d failed", n, s_copy_failed);
    copy_result_error("export", n);
    return n;
}

static void mkdirs_for(const char *path) {
    char dir[HP_PATH_LEN];
    snprintf(dir, sizeof dir, "%s", path);
    for (char *p = dir + 1; *p; p++) {
        if (*p != '/') continue;
        *p = '\0';
        lfs_mkdir(&s_lfs, dir);                              /* LFS_ERR_EXIST is fine */
        *p = '/';
    }
}

int hp_storage_factory(void) {
    if (!s_mounted) return -1;
    lfs_unmount(&s_lfs);
    int err = lfs_format(&s_lfs, &s_cfg);
    if (!err) err = lfs_mount(&s_lfs, &s_cfg);
    if (err) { s_mounted = false; set_error("format", err); return -1; }

    int n = 0;
    for (int i = 0; i < hp_starter_count; i++) {
        const hp_starter_file_t *f = &hp_starter_files[i];
        mkdirs_for(f->path);
        if (hp_storage_write(f->path, f->data, f->len)) n++;
    }
    HP_LOGI(TAG, "unpacked %d of %d starter files", n, hp_starter_count);
    return n;
}

const char *hp_storage_first_boot(void) { return s_first_boot; }

/* --- reading the card directly (sd: paths) --------------------------- */

bool hp_storage_card_read(const char *path, void *buf, size_t buf_size, size_t *out_len) {
    if (out_len) *out_len = 0;
    if (!s_card) { snprintf(s_error, sizeof s_error, "no SD card"); return false; }
    FIL f;
    if (f_open(&f, path, FA_READ) != FR_OK) {
        snprintf(s_error, sizeof s_error, "open sd:%s: not found", path);
        return false;
    }
    FSIZE_t size = f_size(&f);
    UINT got = 0;
    FRESULT fr = f_read(&f, buf, (UINT)buf_size, &got);
    f_close(&f);
    if (fr != FR_OK || size > (FSIZE_t)buf_size) {
        snprintf(s_error, sizeof s_error, "read sd:%s failed", path);
        return false;
    }
    s_error[0] = '\0';
    if (out_len) *out_len = got;
    return true;
}

bool hp_storage_card_list(const char *dir, hp_dir_cb cb, void *ctx) {
    if (!s_card) { snprintf(s_error, sizeof s_error, "no SD card"); return false; }
    DIR d;
    if (f_opendir(&d, dir) != FR_OK) {
        snprintf(s_error, sizeof s_error, "opendir sd:%s: not found", dir);
        return false;
    }
    s_error[0] = '\0';
    hp_dirent_t entry;
    FILINFO fno;
    while (f_readdir(&d, &fno) == FR_OK && fno.fname[0]) {
        if (card_skip(&fno)) continue;
        size_t n = strlen(fno.fname);
        if (n >= sizeof entry.name) n = sizeof entry.name - 1;
        memcpy(entry.name, fno.fname, n);
        entry.name[n] = '\0';
        entry.size   = (uint32_t)fno.fsize;
        entry.is_dir = (fno.fattrib & AM_DIR) != 0;
        if (!cb(&entry, ctx)) break;
    }
    f_closedir(&d);
    return true;
}
