---
task: "twofactor"
needs: ["Frontend.Button", "Frontend"]
builds_on: ["Auth.Mail"]
changes: ["Auth.Session"]
connections: ["Frontend.Button -> TwoFactor via HTTP", "Frontend -> Auth via Cookie-Session"]
---

# Aufgabe: twofactor

Zweiter Faktor

- **Dateien:** `auth/totp.py`

## Rahmenbedingungen

- Django 4.2 _(aus: Auth)_

## Umzusetzen

### TwoFactor — TOTP

- **Fertig, wenn:** 401 ohne Code
- **Benötigt:** `Auth.Mail`

### Auth.Session — Sessions (bestehend, anpassen)

- **Verhalten:** Cookie, 30 Minuten

## Schnittstellen (nicht ändern)

### Frontend.Button — Button

### Frontend — Web

## Bestehender Code (nicht ändern)

### Auth.Mail — Mailversand

- **Rahmenbedingungen:** Django 4.2 _(aus: Auth)_

## Verbindungen

- `Frontend.Button` → `TwoFactor` über **HTTP**: POST /totp
  - **Verhalten:** Bei 401 Fehlermeldung
- `Frontend` → `Auth` über **Cookie-Session**

## Regeln

- Ändere nur die Komponenten unter „Umzusetzen“.
- Die Komponenten unter „Schnittstellen (nicht ändern)“ sind festgelegt. Wenn sie nicht passen, melde das Problem, statt sie zu ändern.
- Komponenten mit „bestehend, anpassen“ gibt es schon: Passe den vorhandenen Code an, statt ihn neu zu schreiben.
- Der Code unter „Bestehender Code (nicht ändern)“ existiert bereits. Nutze ihn, statt ihn nachzubauen, und ändere ihn nicht.
- Die Aufgabe ist erst erledigt, wenn alle „Fertig, wenn“-Kriterien erfüllt sind.
