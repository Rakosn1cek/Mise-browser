# Browser Resource Benchmark Report

Automated multi-process resource evaluation conducted on Linux Wayland.

## Test Configuration
* Workload: 10 simultaneous tabs across standardised reference pages
* Memory Accounting: Proportional Set Size (PSS) via /proc/[pid]/smaps_rollup
* Sampling Window: Settled idle phase after document completion

## Primary Resource Metrics

| Metric | Mise Browser | Brave Origin | Variance |
| :--- | :--- | :--- | :--- |
| **Real RAM (PSS Total)** | **802.0810546875 MB** | **942.7275390625 MB** | **-14.9191021316%** |
| Reported RSS | 2605.5429687500 MB | 2913.0937500000 MB | -307.55078125 MB |
| Private Memory (USS) | 567.0351562500 MB | 630.6132812500 MB | -63.578125 MB |
| Settled CPU Draw | 4.3856985545% | 0.7552125855% | 3.6304859690000004% |
| Process Count | 18 | 21 | -3 |
| Real RAM per Tab | 80.208105468750006 MB | 94.272753906250003 MB | -14.064648437499997 MB |

## Key Insights
1. **Accurate Memory Accounting**: Traditional task managers sum resident set size (RSS), which multiplies shared system libraries across every child process. Proportional Set Size (PSS) divides shared code pages evenly, presenting genuine physical memory usage.
2. **Process Boundary Control**: Mise Browser caps renderer processes via process limits, reducing per-process OS overhead while preserving guest security.
3. **Tab Hibernation Capability**: Mise Browser detaches idle webviews when inactive, releasing guest JavaScript heap memory back to the Linux kernel.
