---
task: "web"
needs: ["TwoFactor"]
builds_on: ["Auth"]
connections: ["Frontend.Button -> TwoFactor via HTTP", "Frontend -> Auth via Cookie-Session"]
---

# Aufgabe: web

## Umzusetzen

### Frontend — Web

### Frontend.Button — Button

## Schnittstellen (nicht ändern)

### TwoFactor — TOTP

## Bestehender Code (nicht ändern)

### Auth — Bestehender Login

- **Rahmenbedingungen:** Django 4.2
- **Dateien:**
  - `auth/views.py`
  - `auth/models.py`

## Verbindungen

- `Frontend.Button` → `TwoFactor` über **HTTP**: POST /totp
  - **Verhalten:** Bei 401 Fehlermeldung
- `Frontend` → `Auth` über **Cookie-Session**

## Regeln

- Ändere nur die Komponenten unter „Umzusetzen“.
- Die Komponenten unter „Schnittstellen (nicht ändern)“ sind festgelegt. Wenn sie nicht passen, melde das Problem, statt sie zu ändern.
- Der Code unter „Bestehender Code (nicht ändern)“ existiert bereits. Nutze ihn, statt ihn nachzubauen, und ändere ihn nicht.
