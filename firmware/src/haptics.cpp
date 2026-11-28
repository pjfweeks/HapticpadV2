#include "haptics.h"

#include <math.h>
#include <string.h>

#include "board.h"
#include "encoder.h"
#include "ipc.h"
#include "log.h"

#include "hardware/sync.h"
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
};
volatile Tune g_tune = { 2.0f, 36.0f, 0.0f, 1.0f, 0.003f, 0.002f };

float deadband(float v, float width) {
    if (v >  width) return v - width;
    if (v < -width) return v + width;
    return 0.0f;
}

/* The other modes, as tuned upstream.  Strength multiplies all of them. */
constexpr float CARDINAL_GAIN   = 6.0f;
constexpr float VISCOUS_GAIN    = 0.35f;
constexpr float RATCHET_GAIN    = 8.0f;
constexpr float FREE_FRICTION   = 0.02f;

/* --- feel ------------------------------------------------------------ */

float torque_for(const hp_haptic_cmd_t &cmd, float angle, float velocity,
                 float &ratchet_anchor) {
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
            float blend = g_tune.stiffness / (peak * n);
            if (blend > 1.0f) blend = 1.0f;
            float shape = blend * s + (1.0f - blend) * s * fabsf(s);
            return -peak * k * shape
                   - g_tune.damping * k * deadband(velocity, g_tune.deadband);
        }

        case HP_HAPTIC_4POINTS:
            return -CARDINAL_GAIN * k * _sin(_normalizeAngle(angle * 4.0f))
                   - 0.2f * k * velocity;

        case HP_HAPTIC_DAMPED:
            /* Resistance grows with speed: the knob feels like it is turning
             * in oil. */
            return -VISCOUS_GAIN * k * velocity;

        case HP_HAPTIC_RATCHET: {
            /* Free in one direction; the anchor follows the wheel forwards and
             * refuses to let it back. */
            if (angle > ratchet_anchor) ratchet_anchor = angle;
            float excursion = ratchet_anchor - angle;
            if (excursion <= 0.0f) return -FREE_FRICTION * velocity;
            return RATCHET_GAIN * k * excursion - 0.2f * k * velocity;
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
 * wheel still has to scroll. */
void emit_ticks(const hp_haptic_cmd_t &cmd, float angle, float &last_tick_angle) {
    uint16_t detents = cmd.detents ? cmd.detents : 24;
    if (cmd.mode == HP_HAPTIC_4POINTS) detents = 4;

    /* Cached across iterations: the divide only matters when the profile
     * changes the detent count, which is roughly never. */
    static uint16_t cached_detents = 0;
    static float step = 0.0f;
    if (detents != cached_detents) {
        cached_detents = detents;
        step = _2PI / (float)detents;
    }

    float delta = angle - last_tick_angle;

    /* A single pass may need to emit several ticks if the wheel was spun hard
     * between iterations, but cap it so a glitch cannot flood the queue. */
    int guard = 0;
    while (fabsf(delta) >= step && guard++ < 32) {
        int8_t dir = delta > 0 ? 1 : -1;
        hp_ipc_tick_push(dir);
        last_tick_angle += (float)dir * step;
        delta = angle - last_tick_angle;
    }
    if (guard >= 32) last_tick_angle = angle;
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

    /* The other modes' damping terms read shaft_velocity, so its estimate
     * has to be both quiet and prompt.  At ~9 kHz a single encoder count
     * between two loop passes reads as a 13 rad/s spike; differencing over at
     * least 2 ms cuts that to 0.75 rad/s, which lets the low-pass be short
     * (it was 10 ms).  Every millisecond of filtering is phase lag at the
     * wheel's resonance; see Tune. */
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
    run_setup();

    hp_haptic_cmd_t cmd;
    hp_ipc_cmd_get(&cmd);
    uint32_t calibrate_seen = cmd.calibrate_seq;

    float last_tick_angle = sensor.getAngle();
    float ratchet_anchor  = last_tick_angle;
    bool  motor_enabled   = true;

    uint32_t loops = 0;
    absolute_time_t next_publish = get_absolute_time();
    absolute_time_t rate_window  = get_absolute_time();
    uint32_t loop_hz = 0;

    hp_haptic_state_t state = {};
    state.ready = true;

    for (;;) {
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
            last_tick_angle = sensor.getAngle();
            ratchet_anchor  = last_tick_angle;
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

        emit_ticks(cmd, angle, last_tick_angle);

        if (motor_enabled) {
            motor.move(torque_for(cmd, angle, velocity, ratchet_anchor));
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
};
}

extern "C" bool hp_haptics_tune_set(const char *name, float value) {
    if (!(value >= 0.0f) || value > 1000.0f) return false;   /* also rejects NaN */
    for (const TuneKey &k : k_tune) {
        if (!strcmp(name, k.name)) {
            if ((k.value == &g_tune.peak || k.value == &g_tune.stiffness) && value <= 0.0f) return false;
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
