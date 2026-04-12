# Architecture Guide — Uneven AI

This document describes the modular architecture of Uneven AI, implemented after the 0.12.0 refactor. The project follows **Clean Architecture** principles to separate business logic from technical infrastructure and delivery mechanisms.

## Core Principles

1.  **Dependency Rule**: Dependencies only flow inwards. Inner layers (Domain) never depend on outer layers (Infrastructure).
2.  **Layered Separation**: Each technical domain (IO, LLM, Analysis) is isolated into its own layer.
3.  **Stability**: Changes in technical details (e.g., switching database libraries or LLM providers) do not affect core business rules.

## The Layers

```mermaid
graph TD
    subgraph Layers
        D[Domain Layer]
        A[Application Layer]
        I[Infrastructure Layer]
        C[CLI / Interface Layer]
    end

    C --> A
    A --> D
    A --> I
    I -.-> D
```

### 1. Domain Layer (`src/domain/`)
The "heart" of the system. Contains the business entities and core services that define how Uneven AI thinks and plans.
- **Entities**: Data structures that represent the state of the system (Projects, Sessions, Findings).
- **Core Services**: Logic that is independent of execution environment (e.g., `IndexPlanner`, `SecurityContext`).

### 2. Application Layer (`src/application/`)
Orchestrates the flow of data between the Domain and Infrastructure layers. This is where the "feature logic" lives.
- **Engines**: The main execution loops (`Engine`, `FixEngine`, `SecurityAnalyzer`).
- **Use Cases**: Specific high-level tasks like "Perform a database analysis" or "Watch for terminal errors".

### 3. Infrastructure Layer (`src/infrastructure/`)
Contains technical adapters and low-level implementations.
- **Adapters**: Bridges to external worlds (`Bridge` for Rust core, `ExternalProviders` for Cloud LLMs).
- **IO**: Filesystem watchers, database loaders, loggers, and web scrapers.
- **Utilities**: Process locks, timeouts, and error parsers.
- **License**: Security and gatekeeping logic.

### 4. Interface/CLI Layer (`src/cli/`)
The primary way users interact with the system.
- **Commands**: Orchestrates the setup of engines and calls application layer methods.
- **Theme**: Visual consistency and UX for the terminal.

## Cross-Cutting Concerns

- **Native Bridge**: The Rust core (`uneven-core`) is treated as an infrastructure adapter. It provides high-performance vector operations and local neural inference.
- **Barrels**: Each layer exposes its public API through an `index.ts` file, preventing deep internal imports and ensuring a clean public interface.
- **Legacy Expansion**: The architecture natively supports adding new languages via infrastructure adapters. v0.12.0 introduces **Bank-Ready** support for COBOL and Assembly, demonstrating how the core logic remains stable while expanding technical capabilities.

---

> [!NOTE]
> This architecture is designed for **maximum local privacy**. No data from the Domain layer ever travels to the Infrastructure layer unless explicitly configured by the user (e.g., using a Cloud LLM provider).
