# Fails the build when the firmware image is larger than LIMIT bytes.
# Called after linking with -DBIN=<path to .bin> -DLIMIT=<bytes>.
file(SIZE "${BIN}" size)
if (size GREATER LIMIT)
    message(FATAL_ERROR "${BIN} is ${size} bytes; the firmware region is ${LIMIT}. "
                        "It would overwrite the filesystem in flash.")
endif ()
math(EXPR pct "${size} * 100 / ${LIMIT}")
message(STATUS "firmware ${size} of ${LIMIT} bytes (${pct}%)")
