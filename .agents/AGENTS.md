# WITHUS Project - Core Engineering Principles

These principles dictate all architectural and implementation decisions for the WITHUS project. They take precedence over implementation convenience.

## 1. Client Scope First
Implement only what is explicitly required by the client's roadmap. Do not introduce additional frameworks, generic abstractions for hypothetical futures, or unrequested optimizations.

## 2. Reuse Before Rewrite
Treat the existing production architecture as the reference implementation. Decision order:
1. Reuse the existing component unchanged.
2. Extend the existing component.
3. Wrap the existing component.
4. Abstract only minimal platform-specific logic.
5. Create a new component only as a last resort (must include technical justification).

## 3. Keep Existing Components
Preserve Authentication, Authorization, Vault, Credential Encryption, Delegated Access Workflow, Session Lifecycle, Audit Logging, Extension Messaging, and existing APIs.

## 4. Minimal Surface Area
Modify the fewest possible files. Avoid large refactors, file reorganizations, and breaking existing APIs.

## 5. Low Regression Policy
Minimize regression risk. Classify changes (No Risk, Low Risk, Medium Risk, High Risk). Always prefer Low Risk over Medium/High Risk solutions.

## 6. Configuration Over Code
Support new platforms by adding metadata, selectors, and configurations, not by duplicating the login workflow.

## 7. Preserve Existing Behaviour
GitHub, Vercel, and GoDaddy are reference implementations. Any behavioral difference in their login, autofill, or session workflows is a regression.

## 8. Avoid Premature Generalization
Do not build complex plugin systems, dynamic loaders, or overly generic dependency injection. Build only what the roadmap requires.

## 9. Preserve Simplicity
Reduce complexity and duplication. Avoid increasing abstraction without measurable benefit.

## 10. Regression Gate
No phase is complete until existing integrations (GitHub, Vercel, GoDaddy) pass perfectly. If a regression occurs, halt implementation, fix it, and re-test.

## 11. Dual Path Rule
Until a platform migration completely passes its dedicated regression gate, keep the Old Path and New Path available. Do not delete `if(GITHUB)` logic until regression confirms the abstraction works perfectly.

## 12. Complexity Budget
Every new abstraction must have a business justification. It must either:
1. Solve a client requirement.
2. Remove duplicated logic.
3. Reduce regression risk.

## 13. UI & UX Consistency (Mandatory)
Maintain the existing WITHUS design system. Follow the current spacing, typography, colors, shadows, border radius, and animations. Do not redesign existing pages. Match existing layouts.

## 14. Component Reuse First
Check whether an existing component already satisfies the requirement. Extend if appropriate. Create new only when no suitable reusable option exists.

## 15. Git Safety Rules & Commit Discipline (Mandatory)
- **STRICT PROHIBITION**: NEVER commit, merge, or push under ANY circumstance unless the user EXPLICITLY asks or commands you to commit, merge, or push. Never commit, merge, or push proactively, automatically, or for cleanup. Wait for explicit user instruction every single time.
- NEVER commit directly to `main` unless explicitly requested by the user.
- NEVER push directly to `main` unless explicitly requested by the user.
- NEVER push to `origin` unless explicitly requested by the user. Push ONLY to `personal`.


## 16. Regression Rule
After every runtime commit, never rely only on build, TypeScript, or lint success. A phase is considered complete ONLY when manual regression passes, extension behavior matches the stable baseline identically, no console/API errors exist, and all existing supported platforms behave identically.

## 17. Documentation Synchronization
Every implementation phase must update project documentation only if the behavior actually changes. If behavior has not changed, do not modify documentation unnecessarily. Avoid stale documentation.

## 18. No Scope Creep
Is this required by the client roadmap? If No → Don't implement it. Do not introduce generic workflow engines, event buses, microservices, complex caching layers, plugin frameworks, or any architectural pattern the client did not request.

## 19. Technical Debt Log
Do not fix architectural smells, duplicated code, or future improvements immediately unless they block implementation or create measurable regression risk. Instead, log them in `docs/tech-debt.md`.

## 20. Keep the Client's Language
Preserve the client's terminology in code, documentation, and commit messages (e.g., "Delegated Access", "Platform Integration", "Platform Configuration", "Gmail OAuth", "OTP", "Secure Session"). Avoid inventing new names for concepts the client has already defined.

## 21. Stable Baseline Preservation
Before every runtime-affecting commit, compare against the stable baseline (`stable-20260805`). Every regression test must confirm identical behavior for GitHub, Vercel, and GoDaddy. Any behavioral difference without a specific client requirement is treated as a regression.

## 22. Migration Complete Before Cleanup
Do not remove legacy registries, legacy flows, legacy resolvers, or legacy provider mappings until GitHub, Vercel, and GoDaddy have all been fully migrated, have passed regression, and the client has accepted the migration. Only then will a dedicated cleanup phase be authorized.

## 23. One Public Entry Point (Extension Login Pipeline)
Any future feature added to the extension must enter the login pipeline through one of these established sequential stages, in this order:

```
Platform Detection   (PlatformConfig.login.usernameSelector present on DOM)
        ↓
Credential Fill      (fillField — username, password)
        ↓
Credential Submit    (submitSelector → click)
        ↓
OTP Watcher          (startOtpWatcher — only if PlatformConfig.otp is defined)
        ↓
Completion           (otpCompleted = true, memory cleared)
```

**Do not introduce parallel login pipelines or alternate autofill engines.**
**Do not bypass or fork the pipeline for individual providers.**
Extend the existing pipeline instead.

Rationale: The pipeline was designed to be sequential and linear so that each stage has exactly one entry point and one exit point. Parallel pipelines create race conditions, duplicate API calls, and make regression testing unpredictable. Any provider-specific behavior must be expressed as configuration (`PlatformConfig`) or as a small, opt-in hook within an existing stage — not as a separate flow.

## PRE-COMMIT CHECKLIST
Before every commit, the AI must output the following questionnaire:
Did I modify existing logic? [YES / NO]
If YES, why couldn't I extend it?
Could this have been implemented by configuration? [YES / NO]
Which client requirement does this satisfy?
Regression Risk: [No / Low / Medium / High]
Files Modified/Added:

## PRE-PUSH CHECKLIST
Before every push, the AI must print:
Current Branch:
Files Modified:
Files Added:
Regression Status:
Build Status:
Destination Branch: (Must be feature/platform-integration-framework)

## Final Default Decision Criterion
When two solutions satisfy the requirements, **always** choose the one that reuses more existing code, modifies fewer files, introduces fewer abstractions, and has the lower regression risk.
