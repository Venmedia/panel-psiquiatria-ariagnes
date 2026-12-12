# Panel Psiquiatria Ariagnes

Sistema integral local de gestión clínica, agenda, mensajería WhatsApp con IA, récipes e informes médicos psiquiátricos para el consultorio de la **Dra. Ariagnes Corona**.

## Características principales

- **Agenda y Citas:** Control de consultas presenciales/telepsiquiatría, horarios estrictos del asistente virtual (`Lunes`, `Miércoles`, `Jueves`), confirmaciones automáticas y alertas a secretaría por WhatsApp.
- **Historia Clínica Psiquiátrica:** Ficha médica completa, examen del estado mental (MSE), escalas psicométricas (`PHQ-9` / `GAD-7`), bitácora por visita y exportación en **HTML** y **PDF**.
- **Récipes e Informes Médicos:** Emisión digital con membrete oficial (`Rp.`, indicaciones e informes médicos para escuelas/adaptaciones curriculares y seguros médicos con codificación **CIE-10**), envío en PDF/PNG por WhatsApp y respaldo en expediente.
- **WhatsApp en Vivo & Asistente IA:** Integración bidireccional en tiempo real (SSE) con **Evolution API**, menú de bienvenida y FAQ determinístico sin costo de tokens, agente IA con rotación **Groq ↔ FreeLLMAPI**, y pausa automática de **60 minutos** ante intervención humana.
- **Google Workspace (opcional):** Sincronización con Google Calendar, Google Contacts y Google Drive por paciente.

## Requisitos e inicio rápido

1. **Node.js 20+** (probado en Node.js v24 con `node:sqlite` nativo).
2. **Docker Desktop** para los servicios auxiliares (`evolution-local/` y `freellmapi-local/`).
3. Configura variables locales:
   ```bash
   cp .env.example .env
   ```
4. Instala dependencias y levanta servicios:
   ```bash
   npm install
   cd evolution-local && docker compose up -d && cd ..
   cd freellmapi-local && docker compose up -d && cd ..
   npm start
   ```
5. Abre `http://localhost:6548`.

> **Privacidad clínica:** `.env`, bases de datos SQLite (`data/`), carpetas de pacientes (`Pacientes/`) y documentos subidos (`public/uploads/`) están excluidos del control de versiones en `.gitignore`.
