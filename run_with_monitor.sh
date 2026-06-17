#!/usr/bin/env bash

CMD="$@"
if [ -z "$CMD" ]; then
  echo "Usage: ./run_with_monitor.sh <command>"
  exit 1
fi

# Create benchmark logs directory to keep the root clean
BENCH_DIR="benchmark-reports/logs"
mkdir -p "$BENCH_DIR"

# Generate timestamp for unique file names
RUN_ID=$(date +"%Y%m%d_%H%M%S")
LOG_FILE="${BENCH_DIR}/benchmark_monitoring_${RUN_ID}.log"
OUTPUT_FILE="${BENCH_DIR}/benchmark_output_${RUN_ID}.log"
CSV_FILE="${BENCH_DIR}/benchmark_stats_${RUN_ID}.csv"

# Measure average network latency to 8.8.8.8 safely
LATENCY=$(ping -c 3 8.8.8.8 2>/dev/null | tail -1 | awk -F '/' '{print $5}')
if [ -z "$LATENCY" ]; then
  LATENCY="Unknown (Offline)"
else
  LATENCY="${LATENCY} ms"
fi

# Capture initial system-wide resource allocation
SYS_MEM=$(free -h | grep Mem | awk '{print "Total: "$2", Used: "$3", Free: "$4}')
SYS_LOAD=$(uptime | awk -F'load average:' '{print $2}' | sed 's/^[ \t]*//')

# Write comprehensive Hardware & System details header
cat << EOF > "$LOG_FILE"
# System & Hardware Details Report
---

## Hardware Information:
- **Hardware Model:**                              Positivo Informatica SA S14BW01
- **Memory:**                                      8.0 GiB
- **Processor:**                                   Intel® Pentium® N3710  × 4
- **Graphics:**                                    Intel® HD Graphics 405 (BSW)
- **Disk Capacity:**                               240.1 GB

## Software Information:
- **Firmware Version:**                            1.20.X
- **OS Name:**                                     Ubuntu 26.04 LTS
- **OS Build:**                                    (null)
- **OS Type:**                                     64-bit
- **GNOME Version:**                               50
- **Windowing System:**                            Wayland
- **Kernel Version:**                              Linux 7.0.0-22-generic

## Initial Run Diagnostics:
- **Date generated:**                              $(date +"%Y-%m-%d %H:%M:%S")
- **Network Latency (RTT to 8.8.8.8):**            $LATENCY
- **System Memory at Start:**                     $SYS_MEM
- **System Load Average at Start:**               $SYS_LOAD

---
=== Starting monitor for: $CMD ===
EOF

# Initialize the CSV file for time-series data
echo "Timestamp,CPU%,MEM%,RSS(KB)" > "$CSV_FILE"

# Start time
START_TIME=$(date +%s)

# Start command in background, redirecting stdout/stderr to unique output file preserving quotes
"$@" > "$OUTPUT_FILE" 2>&1 &
PID=$!


PEAK_RSS=0
PEAK_CPU=0

# Monitor loop while process is running
while kill -0 $PID 2>/dev/null; do
  STATS=$(ps -p $PID -o %cpu,%mem,rss --no-headers 2>/dev/null)
  if [ -n "$STATS" ]; then
    CPU=$(echo $STATS | awk '{print $1}')
    MEM=$(echo $STATS | awk '{print $2}')
    RSS=$(echo $STATS | awk '{print $3}')
    TIMESTAMP=$(date +"%Y-%m-%d %H:%M:%S")
    echo "$TIMESTAMP,$CPU,$MEM,$RSS" >> "$CSV_FILE"
    
    # Calculate peaks natively without external tool dependency
    if [ "$RSS" -gt "$PEAK_RSS" ] 2>/dev/null; then
      PEAK_RSS=$RSS
    fi
    INT_CPU=$(echo "$CPU" | cut -d. -f1)
    if [ "$INT_CPU" -gt "$PEAK_CPU" ] 2>/dev/null; then
      PEAK_CPU=$INT_CPU
    fi
  fi
  sleep 1.0 # Sample every 1.0s to make stats database leaner
done

wait $PID
EXIT_CODE=$?

# Calculate elapsed time
END_TIME=$(date +%s)
DURATION=$((END_TIME - START_TIME))
MINUTES=$((DURATION / 60))
SECONDS=$((DURATION % 60))

cat << EOF >> "$LOG_FILE"

## Final Execution Metrics:
- **Status:**                                        $( [ $EXIT_CODE -eq 0 ] && echo "Success (Exit code: 0)" || echo "Failed (Exit code: $EXIT_CODE)" )
- **Execution Time:**                              ${MINUTES}m ${SECONDS}s (${DURATION} seconds)
- **Peak Memory (RSS):**                           $((PEAK_RSS / 1024)) MB
- **Peak CPU Usage:**                              ${PEAK_CPU}%
- **Time-series Stats Saved to:**                  $CSV_FILE
EOF

# Output the captured stdout/stderr to the console
cat "$OUTPUT_FILE"

echo "Benchmark execution finished."
echo "Hardware logs saved to: $LOG_FILE"
echo "Command output saved to: $OUTPUT_FILE"
echo "Execution Time: ${MINUTES}m ${SECONDS}s | Peak Memory: $((PEAK_RSS / 1024)) MB | Peak CPU: ${PEAK_CPU}%"
