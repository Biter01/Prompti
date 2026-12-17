---
task: "backend_api"
model: "claude-opus-5-5"
needs: ["Frontend.LoginButton"]
builds_on: ["Datenbank.users", "Datenbank"]
connections: ["Frontend.LoginButton -> Backend.restapi via HTTP", "Backend -> Datenbank via SQL über psycopg"]
---

# Aufgabe: backend_api

REST-API für Login bereitstellen

## Rahmenbedingungen

- Bestehende Postgres-Datenbank, Schema siehe db/schema.sql _(aus: Aufgabe backend_api)_

## Umzusetzen

### Backend — Backend, das mit dem Frontend kommuniziert

- **Programmiersprache:** Python 3.12 mit FastAPI
- **Sicherheitsanforderungen:** Passwörter nur gehasht speichern (argon2)

### Backend.restapi — REST-Schnittstelle

- **Verhalten:**
  POST /login nimmt { email, password } entgegen.
  Bei Erfolg: 200 mit JWT, sonst 401 ohne Details.
- **Fertig, wenn:**
  - POST /login liefert bei gültigen Daten ein JWT
  - Fehlversuche liefern 401
  - Tests in tests/test_login.py sind grün
- **Benötigt:** `Datenbank.users`
- **Programmiersprache:** Python 3.12 mit FastAPI _(aus: Backend)_
- **Sicherheitsanforderungen:** Passwörter nur gehasht speichern (argon2) _(aus: Backend)_

## Schnittstellen (nicht ändern)

### Frontend.LoginButton — Login-Button

- **Rahmenbedingungen:** Bereits vorhanden, React 19 mit TypeScript _(aus: Frontend)_
- **Verhalten:** Wird rot, wenn der User ohne Eingabe klickt
- **Programmiersprache:** TypeScript _(aus: Frontend)_
- **design:** Primärfarbe aus theme.ts

## Bestehender Code (nicht ändern)

### Datenbank.users — Tabelle users

- **Verhalten:** Spalten: id, email (eindeutig), password_hash

### Datenbank — Postgres-Datenbank mit Benutzertabelle

- **Dateien:** `db/schema.sql`

## Verbindungen

- `Frontend.LoginButton` → `Backend.restapi` über **HTTP**: POST /login mit JSON { email, password }, Antwort JWT
- `Backend` → `Datenbank` über **SQL über psycopg**

## Feldbedeutungen

- **Programmiersprache:** Sprache, in der implementiert wird
- **Sicherheitsanforderungen:** Muss vom Agent zwingend eingehalten werden

## Regeln

- Ändere nur die Komponenten unter „Umzusetzen“.
- Die Komponenten unter „Schnittstellen (nicht ändern)“ sind festgelegt. Wenn sie nicht passen, melde das Problem, statt sie zu ändern.
- Der Code unter „Bestehender Code (nicht ändern)“ existiert bereits. Nutze ihn, statt ihn nachzubauen, und ändere ihn nicht.
- Die Aufgabe ist erst erledigt, wenn alle „Fertig, wenn“-Kriterien erfüllt sind.
