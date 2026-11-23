#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <esp_random.h>
#include <esp_timer.h>
#include <atomic>

namespace {
constexpr uint32_t kBaud = 921600;
constexpr uint32_t kCount = 600;
constexpr int64_t kPeriodUs = 50000;
constexpr int64_t kRssiPeriodUs = 5000000;
constexpr int64_t kStatsPeriodUs = 5000000;
constexpr uint32_t kOutboundCapacity = 32;
constexpr char kTopic[] = "serialhub/bench/events";

struct Frame {
  char json[112];
  uint32_t sequence;
};

struct Diagnostic {
  const char *kind;
  int64_t timeUs;
  int32_t value;
  int32_t sequence;
};

struct PublishWindow {
  uint32_t attempts = 0;
  int32_t maxUs = 0;
  int32_t slowestSequence = -1;
};

struct NetworkConfig {
  char ssid[33];
  char password[65];
  char host[64];
  char mqttUser[33];
  char mqttPassword[65];
  uint16_t port;
};

NetworkConfig network{};
QueueHandle_t outbound;
QueueHandle_t diagnostics;
portMUX_TYPE publishWindowLock = portMUX_INITIALIZER_UNLOCKED;
PublishWindow publishWindow;
std::atomic<bool> mqttReady{false};
std::atomic<uint32_t> published{0};
std::atomic<uint32_t> publishFailures{0};
std::atomic<uint32_t> diagnosticDrops{0};
bool configured = false;
char command[280];
size_t commandLength = 0;
bool commandOverflow = false;
uint32_t runId = 0;
uint32_t sequence = kCount;
uint32_t skippedQueue = 0;
bool sendMqtt = false;
bool awaitingDrain = false;
int64_t nextEventUs = 0;
int64_t nextStatsUs = 0;
uint32_t queuePeak = 0;

int32_t elapsedUs(int64_t startUs, int64_t endUs) {
  const int64_t duration = endUs - startUs;
  return duration > INT32_MAX ? INT32_MAX : static_cast<int32_t>(duration);
}

void recordDiagnostic(const char *kind, int32_t value = 0, int32_t seq = -1) {
  const Diagnostic diagnostic{kind, esp_timer_get_time(), value, seq};
  if (xQueueSend(diagnostics, &diagnostic, 0) != pdPASS) ++diagnosticDrops;
}

void printDiagnostic(const Diagnostic &entry) {
  Serial0.printf("# DIAG %lld %s %ld %ld\n", static_cast<long long>(entry.timeUs),
                 entry.kind, static_cast<long>(entry.value),
                 static_cast<long>(entry.sequence));
}

void recordPublish(int32_t duration, uint32_t seq) {
  portENTER_CRITICAL(&publishWindowLock);
  if (publishWindow.attempts == 0 || duration > publishWindow.maxUs) {
    publishWindow.maxUs = duration;
    publishWindow.slowestSequence = static_cast<int32_t>(seq);
  }
  ++publishWindow.attempts;
  portEXIT_CRITICAL(&publishWindowLock);
}

void writeMqttStats(int64_t now) {
  portENTER_CRITICAL(&publishWindowLock);
  const PublishWindow window = publishWindow;
  publishWindow = {};
  portEXIT_CRITICAL(&publishWindowLock);

  printDiagnostic({"MQTT_QUEUE_PEAK", now, static_cast<int32_t>(queuePeak), -1});
  printDiagnostic({"MQTT_PUBLISH_ATTEMPTS", now, static_cast<int32_t>(window.attempts), -1});
  if (window.attempts != 0) {
    printDiagnostic({"MQTT_PUBLISH_MAX_US", now, window.maxUs, window.slowestSequence});
  }
  queuePeak = uxQueueMessagesWaiting(outbound);
  nextStatsUs = now + kStatsPeriodUs;
}

void wifiEvent(arduino_event_id_t event, arduino_event_info_t info) {
  switch (event) {
    case ARDUINO_EVENT_WIFI_STA_GOT_IP: recordDiagnostic("WIFI_UP"); break;
    case ARDUINO_EVENT_WIFI_STA_LOST_IP: recordDiagnostic("WIFI_LOST_IP"); break;
    case ARDUINO_EVENT_WIFI_STA_DISCONNECTED:
      recordDiagnostic("WIFI_DOWN", info.wifi_sta_disconnected.reason);
      break;
    default: break;
  }
}

void writeDiagnostics() {
  Diagnostic diagnostic{};
  // Bound UART work per iteration even during a burst of network events.
  for (int i = 0; i < 8 && xQueueReceive(diagnostics, &diagnostic, 0) == pdPASS; ++i) {
    printDiagnostic(diagnostic);
  }
  static uint32_t reportedDrops = 0;
  const uint32_t drops = diagnosticDrops.load();
  if (drops != reportedDrops) {
    Serial0.printf("# DIAG %lld DIAG_DROPS %lu -1\n",
                   static_cast<long long>(esp_timer_get_time()),
                   static_cast<unsigned long>(drops));
    reportedDrops = drops;
  }
}

void publishTask(void *) {
  WiFiClient socket;
  socket.setConnectionTimeout(1500);
  PubSubClient mqtt(socket);
  mqtt.setServer(network.host, network.port);
  mqtt.setSocketTimeout(2);
  char clientId[32];
  snprintf(clientId, sizeof(clientId), "sh-bench-%08lx",
           static_cast<unsigned long>(esp_random()));
  int64_t retryAt = 0;
  int64_t nextRssi = 0;
  int64_t offlineSince = 0;
  auto markOffline = [&](const char *kind) {
    if (mqttReady.exchange(false)) {
      offlineSince = esp_timer_get_time();
      recordDiagnostic(kind, mqtt.state());
    }
  };
  for (;;) {
    if (WiFi.status() != WL_CONNECTED) {
      markOffline("MQTT_DOWN_WIFI");
      if (socket.connected()) socket.stop();
      nextRssi = 0;
      delay(50);
      continue;
    }
    const int64_t now = esp_timer_get_time();
    if (now >= nextRssi) {
      recordDiagnostic("WIFI_RSSI", WiFi.RSSI());
      nextRssi = now + kRssiPeriodUs;
    }
    if (!mqtt.connected()) {
      markOffline("MQTT_DOWN");
      if (now >= retryAt) {
        const int64_t connectStart = esp_timer_get_time();
        const bool connected = network.mqttUser[0]
            ? mqtt.connect(clientId, network.mqttUser, network.mqttPassword)
            : mqtt.connect(clientId);
        const int64_t connectEnd = esp_timer_get_time();
        recordDiagnostic("MQTT_CONNECT_US", elapsedUs(connectStart, connectEnd));
        if (connected) socket.setNoDelay(true);
        recordDiagnostic(connected ? "MQTT_UP" : "MQTT_CONNECT_FAILED", mqtt.state());
        if (connected && offlineSince != 0) {
          recordDiagnostic("MQTT_OFFLINE_US", elapsedUs(offlineSince, connectEnd));
          offlineSince = 0;
        }
        retryAt = esp_timer_get_time() + 2000000;
      }
      delay(10);
      continue;
    }
    const int64_t loopStart = esp_timer_get_time();
    const bool ready = mqtt.loop();
    const int32_t loopUs = elapsedUs(loopStart, esp_timer_get_time());
    if (loopUs >= kPeriodUs) recordDiagnostic("MQTT_LOOP_SLOW_US", loopUs);
    if (ready) mqttReady.store(true);
    else markOffline("MQTT_DOWN");
    Frame frame{};
    if (ready && xQueueReceive(outbound, &frame, pdMS_TO_TICKS(10))) {
      const int64_t publishStart = esp_timer_get_time();
      const bool accepted = mqtt.publish(kTopic, frame.json, false);
      const int32_t publishUs = elapsedUs(publishStart, esp_timer_get_time());
      recordPublish(publishUs, frame.sequence);
      if (publishUs >= kPeriodUs) {
        recordDiagnostic("MQTT_PUBLISH_SLOW_US", publishUs, frame.sequence);
      }
      if (accepted) {
        ++published;
      } else {
        recordDiagnostic("MQTT_PUBLISH_FAILED", mqtt.state(), frame.sequence);
        ++publishFailures;
      }
    }
  }
}

void configure(char *arguments) {
  if (configured || sequence < kCount || awaitingDrain) {
    Serial0.println("# CONFIG_REJECTED reset the board to change settings");
    return;
  }
  char *fields[6] = {arguments};
  for (size_t i = 1; i < 6; ++i) {
    char *separator = strchr(fields[i - 1], '\t');
    if (!separator) {
      Serial0.println("# CONFIG_INVALID");
      return;
    }
    *separator = '\0';
    fields[i] = separator + 1;
  }
  char *end;
  const long port = strtol(fields[3], &end, 10);
  if (!fields[0][0] || strlen(fields[0]) >= sizeof(network.ssid) ||
      strlen(fields[1]) >= sizeof(network.password) || !fields[2][0] ||
      strlen(fields[2]) >= sizeof(network.host) || *end || port < 1 || port > 65535 ||
      strlen(fields[4]) >= sizeof(network.mqttUser) ||
      strlen(fields[5]) >= sizeof(network.mqttPassword)) {
    Serial0.println("# CONFIG_INVALID");
    return;
  }
  strcpy(network.ssid, fields[0]);
  strcpy(network.password, fields[1]);
  strcpy(network.host, fields[2]);
  strcpy(network.mqttUser, fields[4]);
  strcpy(network.mqttPassword, fields[5]);
  network.port = static_cast<uint16_t>(port);
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.onEvent(wifiEvent);
  WiFi.begin(network.ssid, network.password);
  memset(network.password, 0, sizeof(network.password));
  configured = xTaskCreate(publishTask, "bench-mqtt", 6144, nullptr, 1, nullptr) == pdPASS;
  Serial0.println(configured ? "# CONFIG_OK" : "# CONFIG_TASK_FAILED");
}

void beginRun(bool hybrid) {
  if (sequence < kCount || awaitingDrain) {
    Serial0.println("# BUSY");
    return;
  }
  if (hybrid && !mqttReady.load()) {
    Serial0.println("# WAIT_MQTT");
    return;
  }
  runId = esp_random();
  sequence = 0;
  skippedQueue = 0;
  published.store(0);
  publishFailures.store(0);
  sendMqtt = hybrid;
  nextEventUs = esp_timer_get_time();
  nextStatsUs = nextEventUs + kStatsPeriodUs;
  queuePeak = 0;
  Serial0.printf("# STARTED %08lx %lu\n", static_cast<unsigned long>(runId),
                 static_cast<unsigned long>(kCount));
  if (hybrid) Serial0.printf("# MQTT_TRACKING %08lx\n", static_cast<unsigned long>(runId));
}

void readCommands() {
  for (size_t i = 0; i < sizeof(command) && Serial0.available(); ++i) {
    char value = static_cast<char>(Serial0.read());
    if (value == '\n') {
      command[commandLength] = '\0';
      if (!commandOverflow) {
        if (strncmp(command, "CONFIG\t", 7) == 0) configure(command + 7);
        else if (strcmp(command, "START") == 0) beginRun(true);
        else if (strcmp(command, "SERIAL") == 0) beginRun(false);
        else Serial0.println("# UNKNOWN_COMMAND");
      }
      memset(command, 0, sizeof(command));
      commandLength = 0;
      commandOverflow = false;
    } else if (value != '\r') {
      if (commandLength < sizeof(command) - 1) command[commandLength++] = value;
      else commandOverflow = true;
    }
  }
}
}  // namespace

void setup() {
  Serial0.begin(kBaud, SERIAL_8N1);
  outbound = xQueueCreate(kOutboundCapacity, sizeof(Frame));
  diagnostics = xQueueCreate(32, sizeof(Diagnostic));
  if (!outbound || !diagnostics) {
    Serial0.println("# QUEUE_FAILED");
    return;
  }
  Serial0.println("# SERIALHUB_HYBRID_READY");
}

void loop() {
  if (!outbound || !diagnostics) {
    delay(1000);
    return;
  }
  readCommands();
  const int64_t now = esp_timer_get_time();
  if (sequence < kCount && now >= nextEventUs) {
    Frame frame{};
    frame.sequence = sequence;
    snprintf(frame.json, sizeof(frame.json),
             "{\"run\":\"%08lx\",\"seq\":%lu,\"source_us\":%lld}",
             static_cast<unsigned long>(runId), static_cast<unsigned long>(sequence),
             static_cast<long long>(now));
    Serial0.println(frame.json);
    if (sendMqtt) {
      const bool queued = xQueueSend(outbound, &frame, 0) == pdPASS;
      const uint32_t depth = queued ? uxQueueMessagesWaiting(outbound) : kOutboundCapacity;
      if (depth > queuePeak) queuePeak = depth;
      if (!queued && ++skippedQueue == 1) {
        recordDiagnostic("MQTT_QUEUE_FULL", static_cast<int32_t>(depth), sequence);
      }
    }
    ++sequence;
    const int64_t following = nextEventUs + kPeriodUs;
    nextEventUs = following > now ? following : now + kPeriodUs;
    if (sequence == kCount) {
      Serial0.printf("# DONE %08lx %lu %lu\n", static_cast<unsigned long>(runId),
                     static_cast<unsigned long>(sequence), static_cast<unsigned long>(skippedQueue));
      awaitingDrain = sendMqtt;
    }
  }
  const uint32_t sent = published.load();
  const uint32_t failed = publishFailures.load();
  writeDiagnostics();
  const bool drained = awaitingDrain && sent + failed + skippedQueue == kCount &&
      uxQueueMessagesWaiting(diagnostics) == 0;
  if (sendMqtt && (sequence < kCount || awaitingDrain) && (drained || now >= nextStatsUs)) {
    writeMqttStats(esp_timer_get_time());
  }
  if (drained) {
    Serial0.printf("# MQTT_DRAINED %08lx %lu %lu\n", static_cast<unsigned long>(runId),
                   static_cast<unsigned long>(sent), static_cast<unsigned long>(failed));
    awaitingDrain = false;
  }
  delay(1);
}
