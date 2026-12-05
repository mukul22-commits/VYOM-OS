# VYOM Cyber Lab

Isolated practice environments for offensive-security learning (`core/cyber-lab/`).

## Model

| Concept | Detail |
| --- | --- |
| Lab definition | Declared up front: `targetIds`, rules of engagement, CTF flag format |
| Lab target | A target owned by exactly one lab — operations against it are confined to that lab |
| Session | Operator-bound session with a full event log and explicit start/end |
| Flag check | Validates a submitted CTF flag against the lab's declared format (audited) |

## Confinement rules

- A target is actionable only inside its owning lab (`isLabTarget`).
- Agent tool calls that touch a lab target must declare the lab; the agent's
  lab scope is added by the operator at authorization time
  (`authorizeAgent(id, scopeId, { labIds })`).
- Lab operations are high-impact and always pass the confirmation gate.

## Safe workflow (as tested)

1. Operator defines a lab and a lab scope whose target is the lab target.
2. Operator authorizes the agent for the scope + lab.
3. `cyber.lab-session-start` (confirmation-gated) opens a session.
4. `cyber.lab-flag-check` validates `VYOM{...}`-formatted flags — invalid
   formats are rejected; `cyber.lab-session-end` closes the session.

No lab component performs network actions or executes free-form commands.