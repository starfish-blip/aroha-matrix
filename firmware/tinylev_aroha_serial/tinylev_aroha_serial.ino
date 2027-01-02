// AROHA TinyLev 40 kHz Phase-Control Firmware (Arduino Nano ATmega328P @ 16 MHz)
// Wiring (L298N Dual H-Bridge):
//   Top array    -> IN1 = A0 (PC0), IN2 = A1 (PC1)
//   Bottom array -> IN3 = A2 (PC2), IN4 = A3 (PC3)
//   ENA / ENB    -> 5V, Common GND with 9V-12V transducer supply
//
// Serial Protocol: 115200 baud, 3-byte frames [0xAA, cmd, val]
//   cmd 0x01: Set absolute phase (val 0..255 -> 0..399 ticks = 0..360 deg)
//   cmd 0x02: Output enable (val 0 = standby/off, 1 = active 40 kHz)
//   cmd 0x03: Relative phase step (val = signed delta + 128)

#include <avr/io.h>
#include <avr/interrupt.h>

static const uint8_t SYNC_BYTE = 0xAA;
static const uint16_t FULL_CYCLE_TICKS = 400; // 16 MHz / 40 kHz = 400 cycles
static const uint16_t HALF_CYCLE_TICKS = 200; // ICR1 = 199 -> 80 kHz half-period

volatile uint8_t outputEnabled = 0; // Start in safe standby until enabled
volatile uint8_t halfCycle = 0;
volatile uint8_t phaseInvert = 0;
volatile uint8_t syncMode = 1;      // 0 = COMPB delayed, 1 = 0-deg sync, 2 = 180-deg sync
uint16_t currentPhaseTicks = 0;

uint8_t rxState = 0;
uint8_t rxCmd = 0;

static void applyPhaseTicks(uint16_t ticks) {
  ticks %= FULL_CYCLE_TICKS;
  currentPhaseTicks = ticks;
  uint8_t inv = (ticks >= HALF_CYCLE_TICKS) ? 1 : 0;
  uint16_t sub = ticks % HALF_CYCLE_TICKS;

  cli();
  phaseInvert = inv;
  if (sub < 14) {
    syncMode = 1;
    TIMSK1 &= ~(1 << OCIE1B);
  } else if (sub > 186) {
    syncMode = 2;
    TIMSK1 &= ~(1 << OCIE1B);
  } else {
    syncMode = 0;
    OCR1B = sub;
    TIFR1 = (1 << OCF1B);
    TIMSK1 |= (1 << OCIE1B);
  }
  sei();
}

ISR(TIMER1_CAPT_vect) {
  if (!outputEnabled) {
    PORTC &= 0xF0;
    return;
  }
  halfCycle ^= 1;
  uint8_t out = (PORTC & 0xF0) | (halfCycle ? 0x01 : 0x02);
  if (syncMode == 1) {
    out |= (halfCycle ^ phaseInvert) ? 0x04 : 0x08;
  } else if (syncMode == 2) {
    out |= (halfCycle ^ phaseInvert ^ 1) ? 0x04 : 0x08;
  } else {
    out |= (PORTC & 0x0C);
  }
  PORTC = out;
}

ISR(TIMER1_COMPB_vect) {
  if (!outputEnabled) {
    PORTC &= 0xF0;
    return;
  }
  uint8_t bState = halfCycle ^ phaseInvert;
  PORTC = (PORTC & 0xF3) | (bState ? 0x04 : 0x08);
}

void setup() {
  DDRC |= 0x0F;   // A0..A3 as outputs
  PORTC &= 0xF0;  // Safe low on boot

  Serial.begin(115200);

  cli();
  TCCR1A = 0;
  TCCR1B = 0;
  TCNT1 = 0;
  ICR1 = HALF_CYCLE_TICKS - 1; // 199 -> exact 80 kHz CTC (40.000 kHz full wave)
  TCCR1B = (1 << WGM13) | (1 << WGM12) | (1 << CS10); // Mode 12 CTC, prescaler 1
  TIMSK1 = (1 << ICIE1);
  sei();

  applyPhaseTicks(0);
}

void loop() {
  while (Serial.available() > 0) {
    uint8_t b = (uint8_t)Serial.read();
    if (rxState == 0) {
      if (b == SYNC_BYTE) rxState = 1;
    } else if (rxState == 1) {
      rxCmd = b;
      rxState = 2;
    } else {
      uint8_t val = b;
      rxState = 0;
      if (rxCmd == 0x01) {
        uint16_t ticks = (uint16_t)(((uint32_t)val * FULL_CYCLE_TICKS) / 256UL);
        applyPhaseTicks(ticks);
      } else if (rxCmd == 0x02) {
        cli();
        outputEnabled = val ? 1 : 0;
        if (!outputEnabled) PORTC &= 0xF0;
        sei();
      } else if (rxCmd == 0x03) {
        int16_t delta = (int16_t)val - 128;
        int32_t nextTicks = (int32_t)currentPhaseTicks + delta;
        while (nextTicks < 0) nextTicks += FULL_CYCLE_TICKS;
        applyPhaseTicks((uint16_t)(nextTicks % FULL_CYCLE_TICKS));
      }
    }
  }
}