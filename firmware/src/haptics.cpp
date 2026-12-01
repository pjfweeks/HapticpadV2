#include "haptics.h"

#include <math.h>
#include <string.h>

#include "board.h"
#include "encoder.h"
#include "ipc.h"
#include "log.h"

#include "hardware/sync.h"
#include "pico/flash.h"
#include "pico/multicore.h"
#include "pico/stdlib.h"

/* Include only the pieces we build: SimpleFOC.h drags in every sensor driver,
 * several of which need Arduino's SPI/Wire libraries we deliberately do not
 * have. */
#include "BLDCMotor.h"
#include "common/base_classes/Sensor.h"
#include "drivers/BLDCDriver6PWM.h"

#define TAG "foc"

namespace {

/* The PIO decoder already maintains an exact count, so the sensor adapter is
 * a pure conversion - no interrupts, no shared state, no locking. */
class PioEncoderSensor : public Sensor {
public:
    using Sensor::init;             /* protected upstream; we call it directly */

    float getSensorAngle() override {
        int32_t counts = hp_encoder_count() % HP_ENC_CPR;
        if (counts < 0) counts += HP_ENC_CPR;
        return (float)counts * (_2PI / (float)HP_ENC_CPR);
    }
};

PioEncoderSensor sensor;
BLDCMotor      motor(HP_MOT_POLE_PAIRS);
BLDCDriver6PWM driver(HP_MOT_U_H, HP_MOT_U_L,
                      HP_MOT_V_H, HP_MOT_V_L,
                      HP_MOT_W_H, HP_MOT_W_L);

/* Clicky detents pull the wheel toward the nearest detent centre.  Two things
 * set the feel:
 *   - the peak push, felt as the click going over the edge;
 *   - the stiffness at the centre, (peak x detent count) V/rad for a sine.
 * The well is a blend of a sine and sin*|sin|, which has the same peak but is
 * flat at the centre, so the peak stays the same for every detent count while
 * the centre stiffness never exceeds the set value.
 *
 * There is deliberately no damping term in clicky mode.  The motor's own
 * back-EMF damps it with no delay, and that is enough to settle cleanly.  The
 * velocity estimate, by contrast, has to be filtered against encoder
 * quantisation, and a SCOPE capture showed it lagging the true velocity by
 * ~4 ms: 90 degrees at the 60 Hz detent resonance.  Damping that late acts as
 * a second spring and sustained a constant buzz; filtering less turned count
 * jitter into a buzz under a resting finger.  `damping` stays tunable for
 * experiments.
 *
 * How steep a click is, peak x strength x detent count in V/rad, is what
 * sets the wheel buzzing under a resting finger: at 100 detents a 2.0 V
 * peak rocked the wheel across 13 encoder counts at ~61 Hz; 1.4 V left a
 * faint buzz under a firm finger and 1.2 V none, with clicks still clear.
 * So the peak is capped at slope_max / (count x strength): nothing changes
 * up to 60 detents at the default strength, and denser detents get gentler
 * clicks rather than a buzz.
 *
 * Live-tunable over serial (TUNE) so the feel can be dialled in without a
 * rebuild.  Core 0 writes single aligned floats, which the M0+ stores
 * atomically; core 1 reads them every loop.  Strength multiplies peak and
 * damping. */
struct Tune {
    float peak;          /* V, before strength                              */
    float stiffness;     /* V/rad at the detent centre                       */
    float damping;       /* V per rad/s                                     */
    float deadband;      /* rad/s; speed below this is count jitter          */
    float lpf_tf;        /* s, shaft velocity low-pass                       */
    float vel_window;    /* s, minimum time the velocity is differenced over */
    float slope_max;     /* V/rad, most peak x strength x detents allowed    */
};
volatile Tune g_tune = { 2.0f, 36.0f, 0.0f, 1.0f, 0.003f, 0.002f, 120.0f };

float deadband(float v, float width) {
    if (v >  width) return v - width;
    if (v < -width) return v + width;
    return 0.0f;
}

constexpr float FREE_FRICTION   = 0.02f;

/* --- feel ------------------------------------------------------------ */

float torque_for(const hp_haptic_cmd_t &cmd, float angle, float velocity) {
    const float k = cmd.strength;

    switch (cmd.mode) {
        case HP_HAPTIC_CLICKY: {
            /* A well per detent: the wheel is pulled toward the nearest
             * multiple of 2*pi/detents (see Tune for the shape and why there
             * is no damping by default).
             *
             * _sin() is SimpleFOC's table lookup rather than libm's sinf().
             * The M0+ has no FPU, so a software sine in a loop that runs
             * thousands of times a second is worth avoiding. */
            float n = (float)(cmd.detents ? cmd.detents : 24);
            float s = _sin(_normalizeAngle(angle * n));
            /* Share of plain sine: 1 up to 12 detents, less above, so that
             * blend * peak * n never exceeds the stiffness. */
            float peak  = g_tune.peak;
            if (peak * k * n > g_tune.slope_max) peak = g_tune.slope_max / (k * n);
            float blend = g_tune.stiffness / (peak * n);
            if (blend > 1.0f) blend = 1.0f;
            float shape = blend * s + (1.0f - blend) * s * fabsf(s);
            return -peak * k * shape
                   - g_tune.damping * k * deadband(velocity, g_tune.deadband);
        }

        case HP_HAPTIC_FREE:
            /* Not quite zero: a whisper of friction stops the wheel spinning
             * forever after a flick. */
            return -FREE_FRICTION * velocity;

        case HP_HAPTIC_OFF:
        default:
            return 0.0f;
    }
}

/* --- detent ticks ---------------------------------------------------- */

/* Reports one tick per detent crossed, in whichever mode - a free-spinning
 * wheel still has to scroll.
 *
 * The ticks follow the same grid as the clicky wells (multiples of
 * 2*pi/detents), so the count changes as the wheel drops into the next well,
 * where the click is felt.  They used to be counted one step from wherever
 * the last tick fired, a point unrelated to the wells: the count then changed
 * anywhere from just after leaving a well to a second after settling into the
 * next one, as the wheel crept the last bit of the way.
 *
 * A tick fires once the wheel is within CAPTURE of a well's centre, in steps:
 * past the crest between wells (0.5) and falling into the next one.  The gap
 * between 0.3 and 0.7 is the hysteresis that stops a wheel resting on a crest
 * ticking back and forth. */
static constexpr float CAPTURE = 0.3f;

static int32_t nearest_well(float angle, float step) {
    return (int32_t)lroundf(angle / step);
}

void emit_ticks(const hp_haptic_cmd_t &cmd, float angle, int32_t &last_well) {
    uint16_t detents = cmd.detents ? cmd.detents : 24;

    /* Cached across iterations: the divide only matters when the profile
     * changes the detent count, which is roughly never.  A new count is a
     * new grid: start counting from wherever the wheel is on it. */
    static uint16_t cached_detents = 0;
    static float per_rad = 0.0f;     /* wells per radian: a multiply, not a divide */
    if (detents != cached_detents) {
        cached_detents = detents;
        per_rad = (float)detents / _2PI;
        last_well = (int32_t)lroundf(angle * per_rad);
        return;
    }

    float x = angle * per_rad;
    int32_t well = (int32_t)lroundf(x);
    if (well == last_well || fabsf(x - (float)well) > CAPTURE) return;

    /* Several wells at once after a hard spin; capped so a glitch cannot
     * flood the queue. */
    int32_t n = well - last_well;
    int8_t dir = n > 0 ? 1 : -1;
    int32_t count = n > 0 ? n : -n;
    if (count > 32) count = 32;
    for (int32_t i = 0; i < count; i++) hp_ipc_tick_push(dir);
    last_well = well;
}

/* --- scope ----------------------------------------------------------- */

/* A one-shot capture of the control loop at a fixed rate, for tuning: the
 * 100 Hz telemetry is far too slow to see a 30-50 Hz oscillation.  Core 0
 * arms it; core 1 fills it and flags it done. */
struct ScopeSample {
    int32_t count;       /* raw encoder count                     */
    int16_t vel_crad;    /* shaft velocity, centi-rad/s            */
    int16_t vq_mv;       /* commanded q voltage, mV                */
};
static_assert(sizeof(ScopeSample) == 8, "scope sample layout");

ScopeSample       g_scope[HP_SCOPE_SAMPLES];
volatile uint32_t g_scope_period_us;
volatile uint8_t  g_scope_state;    /* 0 idle, 1 armed, 2 running, 3 done */

void scope_task() {
    static uint32_t idx, next_us;
    uint8_t st = g_scope_state;
    if (st == 1) { idx = 0; next_us = time_us_32(); g_scope_state = st = 2; }
    if (st != 2) return;
    uint32_t now = time_us_32();
    if ((int32_t)(now - next_us) < 0) return;
    next_us += g_scope_period_us;
    float v = motor.shaft_velocity * 100.0f, q = motor.voltage.q * 1000.0f;
    g_scope[idx].count    = hp_encoder_count();
    g_scope[idx].vel_crad = (int16_t)(v > 32767.0f ? 32767.0f : (v < -32767.0f ? -32767.0f : v));
    g_scope[idx].vq_mv    = (int16_t)(q > 32767.0f ? 32767.0f : (q < -32767.0f ? -32767.0f : q));
    if (++idx >= HP_SCOPE_SAMPLES) { __dmb(); g_scope_state = 3; }
}

/* --- tone ------------------------------------------------------------ */

/* An experimental beeper: a sine added to the q-axis voltage makes the
 * stator and rotor vibrate at audio rate, and the case radiates it.  It is
 * also a torque, so the wheel buzzes under a finger and clicky detents feel
 * gritty while it plays.
 *
 * Safety: the sum still passes through SimpleFOC's voltage_limit clamp, so
 * a tone can never drive more current than a hard detent already does.  The
 * amplitude is capped at TONE_MAX_V and every tone has a duration (shorter
 * above TONE_LONG_V), so a lost TONE OFF cannot leave the motor singing (and
 * heating) indefinitely.
 *
 * Core 0 writes the request fields and then bumps seq; core 1 re-reads seq
 * after copying them and retries on the next pass if it moved. */
constexpr float    TONE_MIN_HZ  = 20.0f;
constexpr float    TONE_MAX_HZ  = 2000.0f;   /* ~11 kHz loop: well under Nyquist */
/* Space-vector PWM is linear only up to Vdc/sqrt(3), 2.89 V from 5 V.  Past
 * that the driver clamps each phase to the rails and the sine is flattened,
 * which sounds raspy.  Keep the total q voltage a little under it. */
constexpr float    TONE_LINEAR_V = HP_MOT_VOLTAGE_SUPPLY * 0.5774f * 0.97f;
constexpr float    TONE_MAX_V   = 2.8f;
constexpr float    TONE_LONG_V  = 2.0f;      /* above this, tones are short */
constexpr uint32_t TONE_MAX_MS  = 5000;      /* up to TONE_LONG_V           */
constexpr uint32_t TONE_LOUD_MS = 1000;      /* above TONE_LONG_V           */
/* Linear fade in and out.  A fast edge spreads energy either side of the
 * note, and on the prototype that excited the case's rattles even on notes
 * that ring clean when held, so the fades are slow, and shrink to a third of
 * the note each on very short ones. */
constexpr uint32_t TONE_ATTACK_US  = 15000;
constexpr uint32_t TONE_RELEASE_US = 30000;

struct ToneReq {
    volatile uint32_t seq;
    volatile float    hz;
    volatile float    amp;         /* V peak; 0 stops */
    volatile uint32_t ms;
};
ToneReq g_tone_req;

struct Tone {
    uint32_t seen_seq;
    bool     on;
    uint32_t phase;                /* 2^32 = one cycle                 */
    uint32_t inc_per_us;           /* phase step per microsecond       */
    float    amp;
    uint32_t start_us, dur_us, last_us;
    uint32_t attack_us, release_us;
};
Tone g_tone;

void tone_poll() {
    uint32_t seq = g_tone_req.seq;
    if (seq == g_tone.seen_seq) return;
    __dmb();
    float hz = g_tone_req.hz, amp = g_tone_req.amp;
    uint32_t ms = g_tone_req.ms;
    __dmb();
    if (g_tone_req.seq != seq) return;          /* torn: try next pass */
    g_tone.seen_seq = seq;

    if (amp <= 0.0f || ms == 0) { g_tone.on = false; return; }
    /* One float multiply per request, not per loop: 2^32 / 1e6 = 4294.967. */
    g_tone.inc_per_us = (uint32_t)(hz * 4294.967296f);
    g_tone.amp        = amp;
    g_tone.dur_us     = ms * 1000u;
    uint32_t third    = g_tone.dur_us / 3u;
    g_tone.attack_us  = TONE_ATTACK_US  < third ? TONE_ATTACK_US  : third;
    g_tone.release_us = TONE_RELEASE_US < third ? TONE_RELEASE_US : third;
    g_tone.start_us   = g_tone.last_us = time_us_32();
    g_tone.phase      = 0;
    g_tone.on         = true;
}

/* Voltage to add to this pass's q-axis command, at most `room` V peak.
 * Phase comes from the hardware timer, not a loop counter, so the pitch
 * holds even though the loop rate wanders with load. */
float tone_sample(float room) {
    if (!g_tone.on) return 0.0f;
    uint32_t now = time_us_32();
    uint32_t t   = now - g_tone.start_us;
    if (t >= g_tone.dur_us) { g_tone.on = false; return 0.0f; }

    g_tone.phase  += (now - g_tone.last_us) * g_tone.inc_per_us;
    g_tone.last_us = now;

    float env = 1.0f;
    uint32_t left = g_tone.dur_us - t;
    /* Two divides, but only during the fades, a few ms per note. */
    if (t < g_tone.attack_us)     env = (float)t    / (float)g_tone.attack_us;
    if (left < g_tone.release_us) env = (float)left / (float)g_tone.release_us;

    /* Shrink the tone, rather than clip it, when the detent torque already
     * uses some of the linear range. */
    float amp = g_tone.amp < room ? g_tone.amp : room;
    /* _sin() wants [0, 2pi): the phase's top bits map onto it directly. */
    return amp * env * _sin((float)g_tone.phase * (_2PI / 4294967296.0f));
}

/* --- loop gaps ------------------------------------------------------- */

/* The longest time between two loop passes, for STATUS: it shows how long
 * a flash write parks this core.  Core 0 reads it and asks for a reset;
 * core 1 does the reset itself, so only one side ever writes the value. */
volatile uint32_t g_gap_max_us;
volatile bool     g_gap_reset;

/* --- core 1 ---------------------------------------------------------- */

void run_setup() {
    driver.voltage_power_supply = HP_MOT_VOLTAGE_SUPPLY;
    driver.voltage_limit        = HP_MOT_VOLTAGE_LIMIT;
    driver.pwm_frequency        = HP_MOT_PWM_FREQ_HZ;
    driver.dead_zone            = HP_MOT_DEAD_TIME;
    driver.init();

    sensor.init();
    motor.linkSensor(&sensor);
    motor.linkDriver(&driver);

    motor.foc_modulation      = FOCModulationType::SpaceVectorPWM;
    motor.controller          = MotionControlType::torque;
    motor.torque_controller   = TorqueControlType::voltage;
    motor.voltage_sensor_align = HP_MOT_ALIGN_VOLTAGE;
    motor.voltage_limit       = HP_MOT_VOLTAGE_LIMIT;
    motor.velocity_limit      = 100.0f;

    /* shaft_velocity feeds free mode's light friction, the optional clicky
     * damping and the telemetry.  At ~11 kHz a single encoder count between
     * two loop passes reads as a 17 rad/s spike; differencing over at least
     * 2 ms cuts that to 0.75 rad/s, which lets the low-pass be short (it was
     * 10 ms).  Every millisecond of filtering is phase lag at the wheel's
     * resonance; see Tune. */
    sensor.min_elapsed_time   = g_tune.vel_window;
    motor.LPF_velocity.Tf     = g_tune.lpf_tf;
    motor.PID_velocity.P      = 0.2f;
    motor.PID_velocity.I      = 10.0f;
    motor.PID_velocity.D      = 0.0f;

    motor.init();
    motor.initFOC();

    HP_LOGI(TAG, "FOC ready: zero angle %.3f, direction %d",
            (double)motor.zero_electric_angle, (int)motor.sensor_direction);
}

void core1_entry() {
    /* First thing, before any of the setup that runs from flash: let core 0
     * park this core while it erases or programs flash (storage.c).  Core 0
     * waits for this in hp_haptics_start, so no write can catch us mid-way. */
    flash_safe_execute_core_init();

    run_setup();

    hp_haptic_cmd_t cmd;
    hp_ipc_cmd_get(&cmd);
    uint32_t calibrate_seen = cmd.calibrate_seq;

    int32_t last_well = 0;           /* set on the first pass by emit_ticks */
    bool  motor_enabled   = true;

    uint32_t loops = 0;
    absolute_time_t next_publish = get_absolute_time();
    absolute_time_t rate_window  = get_absolute_time();
    uint32_t loop_hz = 0;

    hp_haptic_state_t state = {};
    state.ready = true;

    uint32_t last_pass_us = time_us_32();

    for (;;) {
        uint32_t now_us = time_us_32();
        uint32_t gap = now_us - last_pass_us;
        last_pass_us = now_us;
        if (g_gap_reset) { g_gap_max_us = 0; g_gap_reset = false; }
        else if (gap > g_gap_max_us) g_gap_max_us = gap;

        motor.loopFOC();

        hp_ipc_cmd_get(&cmd);

        if (cmd.calibrate_seq != calibrate_seen) {
            calibrate_seen = cmd.calibrate_seq;
            HP_LOGI(TAG, "re-running alignment on request");
            state.ready = false;
            hp_ipc_state_set(&state);
            motor.initFOC();
            state.ready = true;
            state.fault = motor.motor_status == FOCMotorStatus::motor_ready
                        ? HP_FAULT_NONE : HP_FAULT_ALIGN_FAILED;
            last_well = nearest_well(sensor.getAngle(), _2PI / (float)(cmd.detents ? cmd.detents : 24));
        }

        if (cmd.enabled != motor_enabled) {
            motor_enabled = cmd.enabled;
            if (motor_enabled) motor.enable(); else motor.disable();
            HP_LOGD(TAG, "motor %s", motor_enabled ? "enabled" : "parked");
        }

        sensor.min_elapsed_time = g_tune.vel_window;
        motor.LPF_velocity.Tf   = g_tune.lpf_tf;

        float angle    = sensor.getAngle();
        float velocity = motor.shaft_velocity;

        emit_ticks(cmd, angle, last_well);

        tone_poll();
        /* A parked motor plays nothing, and a tone asked for while parked is
         * dropped, not held until the screensaver wakes the motor. */
        if (!motor_enabled) g_tone.on = false;
        if (motor_enabled) {
            float base = torque_for(cmd, angle, velocity);
            float room = TONE_LINEAR_V - fabsf(base);
            motor.move(base + tone_sample(room > 0.0f ? room : 0.0f));
        }

        scope_task();

        loops++;
        if (absolute_time_diff_us(rate_window, get_absolute_time()) >= 1000000) {
            loop_hz = loops;
            loops = 0;
            rate_window = get_absolute_time();
        }

        /* Telemetry at 100 Hz is plenty for the LEDs and the status screen,
         * and keeps the seqlock writes out of the control loop's way. */
        if (absolute_time_diff_us(get_absolute_time(), next_publish) <= 0) {
            next_publish = make_timeout_time_ms(10);
            state.angle     = angle;
            state.velocity  = velocity;
            state.voltage_q = motor.voltage.q;
            state.loop_hz   = loop_hz;
            state.heartbeat++;
            hp_ipc_state_set(&state);
        }
    }
}

}  /* namespace */

extern "C" void hp_haptics_start(void) {
    multicore_launch_core1(core1_entry);
    while (!multicore_lockout_victim_is_initialized(1)) tight_loop_contents();
}

/* --- tuning and scope, called from core 0 ------------------------------ */

namespace {
struct TuneKey { const char *name; volatile float *value; };
const TuneKey k_tune[] = {
    { "peak",       &g_tune.peak       },
    { "stiffness",  &g_tune.stiffness  },
    { "damping",    &g_tune.damping    },
    { "deadband",   &g_tune.deadband   },
    { "lpf_tf",     &g_tune.lpf_tf     },
    { "vel_window", &g_tune.vel_window },
    { "slope_max",  &g_tune.slope_max  },
};
}

extern "C" bool hp_haptics_tune_set(const char *name, float value) {
    if (!(value >= 0.0f) || value > 1000.0f) return false;   /* also rejects NaN */
    for (const TuneKey &k : k_tune) {
        if (!strcmp(name, k.name)) {
            if ((k.value == &g_tune.peak || k.value == &g_tune.stiffness || k.value == &g_tune.slope_max) &&
                value <= 0.0f) return false;
            *k.value = value;
            return true;
        }
    }
    return false;
}

extern "C" int hp_haptics_tune_count(void) { return (int)(sizeof k_tune / sizeof k_tune[0]); }

extern "C" const char *hp_haptics_tune_get(int i, float *value) {
    if (i < 0 || i >= hp_haptics_tune_count()) return nullptr;
    *value = *k_tune[i].value;
    return k_tune[i].name;
}

extern "C" bool hp_haptics_scope_arm(uint32_t rate_hz) {
    if (rate_hz < 100 || rate_hz > 4000 || g_scope_state == 1 || g_scope_state == 2) return false;
    g_scope_period_us = 1000000u / rate_hz;
    __dmb();
    g_scope_state = 1;
    return true;
}

extern "C" const void *hp_haptics_scope_data(size_t *len) {
    if (g_scope_state != 3) return nullptr;
    __dmb();
    *len = sizeof g_scope;
    return g_scope;
}

extern "C" uint32_t hp_haptics_gap_take(void) {
    uint32_t v = g_gap_max_us;
    g_gap_reset = true;
    return v;
}

extern "C" bool hp_haptics_tone(float hz, float volts, uint32_t ms) {
    if (volts > 0.0f) {
        if (!(hz >= TONE_MIN_HZ && hz <= TONE_MAX_HZ)) return false;   /* rejects NaN */
        if (!(volts <= TONE_MAX_V) || ms == 0) return false;
        if (ms > (volts > TONE_LONG_V ? TONE_LOUD_MS : TONE_MAX_MS)) return false;
    } else {
        volts = 0.0f;
    }
    g_tone_req.hz  = hz;
    g_tone_req.amp = volts;
    g_tone_req.ms  = ms;
    __dmb();
    g_tone_req.seq = g_tone_req.seq + 1;
    return true;
}
