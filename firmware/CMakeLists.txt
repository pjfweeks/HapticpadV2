cmake_minimum_required(VERSION 3.13)

# The 16 MB Waveshare RP2040-Plus is required: profiles and settings live in
# the flash after the firmware (see src/storage.c), 15 MB of it.
set(PICO_BOARD waveshare_rp2040_plus_16mb CACHE STRING "Target board")
include(pico_sdk_import.cmake)

project(hapticpad C CXX ASM)
set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_EXTENSIONS OFF)

pico_sdk_init()

include(cmake/dependencies.cmake)

add_executable(hapticpad
    src/main.c
    src/log.c
    src/ipc.c
    src/input.c
    src/led.c
    src/ssd1309.c
    src/gfx.c
    src/ui.c
    src/storage.c
    src/ini.c
    src/settings.c
    src/profile.c
    src/keycodes.c
    src/macro.c
    src/usb_descriptors.c
    src/hid.c
    src/cdc_protocol.c
    src/encoder.c
    src/wheel.c
    src/haptics.cpp
    src/sound.c
    src/show.c
)

# The starter set: sd-card/ packed into the firmware (src/starter.h).
set(STARTER_DIR ${CMAKE_CURRENT_LIST_DIR}/../sd-card)
set(STARTER_C ${CMAKE_CURRENT_BINARY_DIR}/generated/starter_files.c)
file(GLOB_RECURSE STARTER_FILES CONFIGURE_DEPENDS ${STARTER_DIR}/*)
add_custom_command(OUTPUT ${STARTER_C}
    COMMAND ${CMAKE_COMMAND} -E make_directory ${CMAKE_CURRENT_BINARY_DIR}/generated
    COMMAND ${CMAKE_COMMAND} -DSRC=${STARTER_DIR} -DOUT=${STARTER_C}
            -P ${CMAKE_CURRENT_LIST_DIR}/cmake/embed_starter.cmake
    DEPENDS ${STARTER_FILES} ${CMAKE_CURRENT_LIST_DIR}/cmake/embed_starter.cmake
    VERBATIM)
target_sources(hapticpad PRIVATE ${STARTER_C})

target_include_directories(hapticpad PRIVATE
    ${CMAKE_CURRENT_LIST_DIR}/src
    ${CMAKE_CURRENT_LIST_DIR}   # for tusb_config.h
)

# PIO programs are assembled at build time into generated headers.
pico_generate_pio_header(hapticpad ${CMAKE_CURRENT_LIST_DIR}/pio/ws2812.pio)
pico_generate_pio_header(hapticpad ${CMAKE_CURRENT_LIST_DIR}/pio/disp_spi.pio)
pico_generate_pio_header(hapticpad ${CMAKE_CURRENT_LIST_DIR}/pio/quadrature.pio)

target_link_libraries(hapticpad
    pico_stdlib
    pico_multicore
    pico_unique_id
    hardware_pio
    hardware_dma
    hardware_spi
    hardware_pwm
    hardware_clocks
    hardware_flash
    hardware_watchdog
    hardware_sync
    tinyusb_device
    tinyusb_board
    pico_flash
    pico_fatfs
    littlefs
    simplefoc
)

# We drive USB ourselves (HID + CDC), so the SDK must not also claim stdio
# over USB.  Serial logging goes out on our own CDC interface instead.
pico_enable_stdio_usb(hapticpad 0)
pico_enable_stdio_uart(hapticpad 0)

target_compile_options(hapticpad PRIVATE
    -Wall -Wextra -Wno-unused-parameter
    $<$<CONFIG:Debug>:-Og -g3>
)

# Build type default: Debug keeps symbols and assertions for SWD sessions.
if (NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE RelWithDebInfo)
endif ()

# Core 1's motor loop runs from RAM: see memmap_hapticpad.ld.  The float
# routines it leans on (the M0+ has no FPU) go to RAM with it.
pico_set_linker_script(hapticpad ${CMAKE_CURRENT_LIST_DIR}/memmap_hapticpad.ld)
target_compile_definitions(hapticpad PRIVATE PICO_FLOAT_IN_RAM=1)

pico_add_extra_outputs(hapticpad)   # .uf2, .hex, .bin, .dis, .elf.map

# The filesystem starts 1 MB into flash.  A program that grew past that would
# be written over the profiles by the next update, so refuse to build it.
add_custom_command(TARGET hapticpad POST_BUILD
    COMMAND ${CMAKE_COMMAND} -DBIN=$<TARGET_FILE_DIR:hapticpad>/hapticpad.bin
            -DLIMIT=1048576 -P ${CMAKE_CURRENT_LIST_DIR}/cmake/check_size.cmake
    VERBATIM)
