# 📚 DOCUMENTACIÓN OFICIAL — GESTIÓN DE CONSULTAS PSIQUIÁTRICAS
**Consultorio Psiquiátrico Dra. Ariagnes Corona**  
*Plataforma integral de agendamiento, atención al público por WhatsApp (FAQ sin IA + Agente IA), historia clínica psiquiátrica, bitácora de atención y emisión de récipes médicos digitales.*

---

## 🗺️ Índice de Documentación

| Documento | Contenido |
| :--- | :--- |
| [`BENCHMARK_SISTEMAS_PSIQUIATRICOS.md`](BENCHMARK_SISTEMAS_PSIQUIATRICOS.md) | Análisis comparativo entre Clinident (producción) y sistemas líderes de gestión psiquiátrica (MyPsicoAgenda, IA Clini, Historamed, AgendaPro, Klinikare, Pabau). |
| [`ARQUITECTURA_Y_MODULOS.md`](ARQUITECTURA_Y_MODULOS.md) | Especificación técnica completa: Backend Node.js/SQLite, Frontend SPA, Motor de Respuestas Automáticas (FAQ sin IA), Agente PsicoBot IA, Bitácora Psiquiátrica, Examen del Estado Mental, Escalas PHQ-9/GAD-7, Récipes y Despliegue. |

---

## 🎯 Resumen de Adaptación desde Clinident (Producción)

| Área | En Clinident (Odontología) | En Gestión de Consultas Psiquiátricas |
| :--- | :--- | :--- |
| **Especialistas** | Multi-doctor (Dra. Maryelin + Dr. Jesús) | **Especialista única: Dra. Ariagnes Corona** (Médico Psiquiatra) |
| **Registro Clínico** | Odontograma SVG (32/20 piezas y superficies) + procedimientos dentales | **Bitácora de Atención Psiquiátrica**, **Examen del Estado Mental (MSE)** y **Escalas Psicométricas (PHQ-9 / GAD-7)** |
| **Anamnesis** | Alergias, bruxismo, cirugías orales | **Antecedentes psiquiátricos y familiares, historia farmacológica, hábitos, red de apoyo, alergias** |
| **Atención al Público (Bot)** | 100% LLM (Groq → Cerebras) con tool calling | **Motor híbrido:** 1) **Respuestas Automáticas (FAQ sin IA)** guardadas en BD para ubicación, costo, horario, etc.; 2) **Agente IA** para citas, disponibilidad y dudas complejas |
| **Urgencias** | Urgencia dental (dolor agudo, hemorragia) | **Protocolo de Crisis / Urgencia Psiquiátrica** con alerta inmediata a la Dra. Corona |
| **Récipes** | Plantillas dentales + alerta de antibióticos | **Membrete Psiquiátrico Dra. Ariagnes Corona (Rp. + Indicaciones)**, atajos psicofarmacológicos y **alerta normativa de psicotrópicos / sustancias controladas** |
| **Catálogo** | Tratamientos dentales (`tratamientos`) | **Tipos de Consulta y Servicios Psiquiátricos** (Primera vez, Control, Psicoterapia, Teleconsulta, Informes) |

---

## ⚡ Especificación Técnica Base
- **Motor:** Node.js v24 + Express v4 (`server/index.js`)
- **Base de Datos:** SQLite nativo (`node:sqlite`, modo `WAL`, `foreign_keys = ON`, `busy_timeout = 5000`) en `data/psiquiatria_ariagnes.db`
- **Puerto por defecto (local):** `6548` (configurable en `.env`)
- **Canales:** Evolution API (WhatsApp Web en vivo) + Google Workspace (Calendar, Drive, Contacts) + Groq/Cerebras LLM
