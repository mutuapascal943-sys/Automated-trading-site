# Forex AI Pro — Official Application Workflow Architecture Flow Chart

```mermaid
graph TD
    A[Market Data Ingestion: Deriv Public WebSocket] --> B[Instrument Identification & Data Validation]
    B --> C[Parallel Timeframe Taskers: H4, M15, M5, M1]

    subgraph Phase1 [Phase 1 — Opportunity Discovery]
        C --> D1[Market Structure & Trend Bias]
        C --> D2[BOS & CHoCH]
        C --> D3[Liquidity Zones & S/R]
        C --> D4[FVG / IFVG & Order Blocks]
        C --> D5[Fibonacci & CRT]
    end

    Phase1 --> E[Unified Strategy Evaluation: Momentum, S/R, Fibonacci, ICT, CHoCH, Technical/SMC]

    subgraph Phase2 [Phase 2 — Confirmation & Qualification]
        E --> F1[HTF / LTF Directional Alignment]
        E --> F2[Strategy Agreement & Conflict Resolution]
        E --> F3[ML Compatibility & Availability]
        E --> F4[Data Freshness Check]
        F1 --> G[The 10 Hard Qualification Gates & 85% Confidence Threshold]
        F2 --> G
        F3 --> G
        F4 --> G
    end

    G --> H[Central Consensus Engine]

    H -->|Passes all 10 gates & >= 85% confidence| I[Qualified BUY / QUALIFIED SELL Signal]
    H -->|Fails any gate or < 85% confidence| J[WAIT — Internal Non-Qualification Outcome]

    I --> K[Client Dashboard & Signal History (5-Field Card)]
    J --> L[Continue Background Multi-Market Scanning / Rotation]

    style I fill:#00D4AA,stroke:#333,stroke-width:2px,color:#000
    style J fill:#F87171,stroke:#333,stroke-width:2px,color:#000
    style G fill:#38BDF8,stroke:#333,stroke-width:2px,color:#000
```
