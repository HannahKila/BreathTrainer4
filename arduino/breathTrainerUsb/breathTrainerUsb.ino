// Breathe Trainer — UNO R4 WiFi, USB only
//
// Reads the pressure sensor on A0 and prints the change from the resting
// baseline over USB (115200), one number per line — the same output as the
// original breathTrainer.ino, which the app's sensor bridge reads.
//
// While you blow, the on-board 12×8 LED matrix shows rings rippling out
// from the centre. Blow harder → the rings travel faster and appear more often.
//
// Battery light (white LED, demo battery — there is no real battery to measure):
//   LED long leg (+) → pin 7 → LED → 330Ω–1kΩ resistor → GND
//   - Steady on                    = battery OK
//   - Blinking                     = battery low (starts LOW_BATTERY_AFTER_MS after power-on / last charge)
//   - Steady on with a short dark  = charging (the app's charge button sends "CHARGE ON" / "CHARGE OFF")
//   Once a second the board prints "BAT:ok", "BAT:low" or "BAT:charging" for the app.
//
// No extra libraries needed (Arduino_LED_Matrix comes with the UNO R4 core).

#include "Arduino_LED_Matrix.h"

const int pressurePin = A0;  // sensor signal wire
const unsigned long SAMPLE_INTERVAL_MS = 20;   // 50 readings per second
const unsigned long FRAME_INTERVAL_MS = 50;    // 20 animation frames per second

// Battery light
const int LED_PIN = 7;                                   // white LED (+ 220Ω resistor to GND)
const unsigned long LOW_BATTERY_AFTER_MS = 2UL * 60 * 1000; // 2 minutes after power-on
const unsigned long BLINK_INTERVAL_MS = 500;             // blink speed when low
const unsigned long CHARGE_CYCLE_MS = 1500;              // charging: one short dark blink every 1.5 s
const unsigned long CHARGE_DARK_MS = 150;                // ...lasting this long
const unsigned long BATTERY_REPORT_MS = 1000;            // tell the app once a second
unsigned long lastBatteryReportAt = 0;
unsigned long batteryFullAt = 0;   // when the battery was last full (power-on or end of charging)
bool charging = false;
String command = "";

// Blow detection (in ADC counts; resting noise is about ±1)
const float BLOW_ON = 3.0;     // smoothed |change| above this → blowing
const float BLOW_OFF = 1.8;    // ...and below this → stopped
const float STRONG_BLOW = 40;  // change at which the ripple reaches top speed
const float SMOOTHING = 0.2;   // how quickly the smoothed level follows readings
const float DRIFT_RATE = 0.01; // how quickly the resting baseline follows slow drift

ArduinoLEDMatrix matrix;
uint8_t frame[8][12];

float baseline = 0;
float level = 0;       // smoothed |change from baseline|
bool blowing = false;
unsigned long lastSampleAt = 0;
unsigned long lastFrameAt = 0;

// Ripple rings
const int MAX_RINGS = 4;
float ringRadius[MAX_RINGS];
bool ringActive[MAX_RINGS];
float sinceLastRing = 0;

void spawnRing() {
  for (int i = 0; i < MAX_RINGS; i++) {
    if (!ringActive[i]) {
      ringActive[i] = true;
      ringRadius[i] = 0;
      return;
    }
  }
}

void drawRipple() {
  // 0 = gentle breath, 1 = strong breath
  float strength = constrain((level - BLOW_ON) / (STRONG_BLOW - BLOW_ON), 0.0, 1.0);
  float speed = 0.25 + strength * 0.45;   // pixels per frame
  float spacing = 3.2 - strength * 1.2;   // pixels between rings

  if (blowing) {
    sinceLastRing += speed;
    if (sinceLastRing >= spacing) {
      spawnRing();
      sinceLastRing = 0;
    }
  } else {
    sinceLastRing = spacing; // a new breath starts with a ring straight away
  }

  memset(frame, 0, sizeof(frame));
  const float cx = 5.5, cy = 3.5;
  for (int r = 0; r < MAX_RINGS; r++) {
    if (!ringActive[r]) continue;
    ringRadius[r] += speed;
    if (ringRadius[r] > 7.5) {     // left the matrix: let rings finish after you stop
      ringActive[r] = false;
      continue;
    }
    for (int y = 0; y < 8; y++) {
      for (int x = 0; x < 12; x++) {
        float d = sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
        if (fabs(d - ringRadius[r]) < 0.6) frame[y][x] = 1;
      }
    }
  }
  matrix.renderBitmap(frame, 8, 12);
}

void reportBattery(bool low) {
  Serial.println(charging ? "BAT:charging" : low ? "BAT:low" : "BAT:ok");
}

// Commands from the app (one per line): "CHARGE ON" / "CHARGE OFF"
void readCommands(unsigned long now) {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') {
      if (command.length() < 32) command += c;
      continue;
    }
    command.trim();
    if (command == "CHARGE ON") {
      charging = true;
    } else if (command == "CHARGE OFF") {
      charging = false;
      batteryFullAt = now; // charged: the 2-minute countdown starts again
    }
    command = "";
    lastBatteryReportAt = now;
    reportBattery(false);
  }
}

void updateBatteryLight(unsigned long now) {
  bool low = !charging && now - batteryFullAt >= LOW_BATTERY_AFTER_MS;
  bool on;
  if (charging) on = (now % CHARGE_CYCLE_MS) >= CHARGE_DARK_MS; // on, short dark, on…
  else if (low) on = (now / BLINK_INTERVAL_MS) % 2 == 0;       // blinking
  else on = true;                                              // steady
  digitalWrite(LED_PIN, on ? HIGH : LOW);

  if (now - lastBatteryReportAt >= BATTERY_REPORT_MS) {
    lastBatteryReportAt = now;
    reportBattery(low);
  }
}

void setup() {
  Serial.begin(115200);
  matrix.begin();
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH); // light up as soon as it gets power

  // Stay still for the first 2 seconds — don't blow
  long total = 0;
  for (int i = 0; i < 100; i++) {
    total += analogRead(pressurePin);
    delay(20);
  }
  baseline = total / 100.0;
}

void loop() {
  unsigned long now = millis();

  if (now - lastSampleAt >= SAMPLE_INTERVAL_MS) {
    lastSampleAt = now;

    int rawValue = analogRead(pressurePin);
    float delta = rawValue - baseline;

    // Same output as before: change from the resting baseline
    Serial.println(delta, 1);

    level += (fabs(delta) - level) * SMOOTHING;
    if (!blowing && level > BLOW_ON) blowing = true;
    if (blowing && level < BLOW_OFF) blowing = false;

    // Follow slow sensor drift only while resting, so a breath is never absorbed
    if (!blowing) baseline += delta * DRIFT_RATE;
  }

  if (now - lastFrameAt >= FRAME_INTERVAL_MS) {
    lastFrameAt = now;
    drawRipple();
  }

  readCommands(now);
  updateBatteryLight(now);
}
