# Packs the repo's sd-card/ folder into C arrays: the starter set the pad
# unpacks on a first boot with no card, and on FACTORY.
# Called with -DSRC=<sd-card dir> -DOUT=<generated .c file>.
file(GLOB_RECURSE files RELATIVE "${SRC}" "${SRC}/*")
list(SORT files)
set(body "")
set(table "")
set(i 0)
foreach (f IN LISTS files)
    if (f STREQUAL "README.md")
        continue()                      # about the card, not for it
    endif ()
    file(READ "${SRC}/${f}" hex HEX)
    string(LENGTH "${hex}" n)
    math(EXPR len "${n} / 2")
    string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," bytes "${hex}")
    string(APPEND body "static const uint8_t f${i}[] = { ${bytes} };\n")
    string(APPEND table "    { \"/${f}\", f${i}, ${len} },\n")
    math(EXPR i "${i} + 1")
endforeach ()
file(WRITE "${OUT}.tmp"
"/* Generated from sd-card/ by cmake/embed_starter.cmake - do not edit. */
#include \"starter.h\"

${body}
const hp_starter_file_t hp_starter_files[] = {
${table}};
const int hp_starter_count = ${i};
")
# Only touch the output when it changed, so an unchanged set rebuilds nothing.
execute_process(COMMAND ${CMAKE_COMMAND} -E copy_if_different "${OUT}.tmp" "${OUT}")
file(REMOVE "${OUT}.tmp")
