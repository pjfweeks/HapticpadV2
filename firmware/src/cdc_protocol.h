/* cdc_protocol.h - the wire protocol the desktop configurator speaks.
 *
 * Deliberately line-based ASCII: you can drive the entire pad from a plain
 * serial terminal, which makes both the firmware and the GUI far easier to
 * debug than an opaque binary framing would.  Binary payloads (icons, profile
 * files) travel as base64 so the transport stays text.
 *
 * Request/response shape:
 *   every command answers with zero or more "+" data lines, then exactly one
 *   terminator: "OK" (optionally with text) or "ERR <reason>".
 *   Lines beginning with "#" are asynchronous log output and may appear at
 *   any time; a client that ignores them still sees a well-formed exchange.
 *
 * Commands:
 *   PING                    identity handshake
 *   INFO                    device, storage and firmware facts
 *   STATUS                  live telemetry (wheel, queues, screen)
 *   GET  <key>              read one setting: +key<TAB>value
 *   SET  <key> <value>      change one setting (applied now, saved ~2 s later)
 *   CONFIG                  the whole config.txt, base64
 *   SAVE                    flush settings to flash now
 *   PROFILES                list profile files
 *   PROFILE <file>          make that profile active
 *   PROFILE                 dump the active profile as parsed
 *   RESCAN                  re-mount storage and the card, reload the active profile
 *   LIST <dir>              directory listing; sd:<dir> lists the card
 *   READ <path>             file contents, base64; sd:<path> reads the card
 *   WRITE <path>            base64 lines follow, terminated by "." (max 4096 bytes)
 *   DELETE <path>           remove a file
 *   MKDIR <path>            create a directory
 *   TEST <action>           perform one action, e.g. TEST CTRL+C
 *   TUNE [<key> <value>]    list or change live haptic constants (not saved)
 *   SCOPE [<hz>] | SCOPE DUMP arm a 512-sample FOC capture (1000 Hz); dump it
 *   TONE <hz> [<v> [<ms>]]  experimental: sine on the motor q axis; TONE OFF
 *   TONE CHIME <name> [<%>] preview a startup chime: boot, boot1..boot10
 *   SHOW <dir> [<%> [<s>]]  full-screen animation and tune from a folder; SHOW OFF
 *   IMPORT | EXPORT         copy every file card -> flash | flash -> card
 *   FACTORY YES             erase flash back to the starter set
 *   RELOAD                  read settings and profiles again, as at boot
 *   LOG <off|error|warn|info|debug>
 *   BOOTSEL                 reboot into the USB firmware bootloader
 *   REBOOT                  restart the firmware
 *
 * Paths are one word of at most 63 characters (plus an "sd:" prefix);
 * anything else is refused, as is a line longer than 511 characters.
 */
#ifndef HP_CDC_PROTOCOL_H
#define HP_CDC_PROTOCOL_H


#ifdef __cplusplus
extern "C" {
#endif
void hp_cdc_init(void);
void hp_cdc_task(void);

#ifdef __cplusplus
}
#endif

#endif /* HP_CDC_PROTOCOL_H */
