# 🔬 BENCHMARK DE SISTEMAS DE GESTIÓN PSIQUIÁTRICA Y ADAPTACIÓN DE CLINIDENT

Este documento recopila las capacidades clave de **Clinident v2.0 (Producción)** junto con las mejores prácticas de sistemas especializados en psiquiatría y salud mental (como *MyPsicoAgenda*, *IA Clini*, *Historamed*, *AgendaPro*, *Klinikare* y *Pabau*) para construir **Gestión de Consultas Psiquiátricas — Dra. Ariagnes Corona**.

---

## 1. Lo mejor rescatado de Clinident (Producción)

1. **Arquitectura Ligera y Portátil (Zero-C++ Native Build):**
   - `Node.js v24` con `node:sqlite` nativo en modo `WAL`, garantizando portabilidad directa entre desarrollo local en Windows y despliegue en VPS Linux.
   - SPA en HTML/CSS/JS puro sin frameworks pesados, carga instantánea y soporte móvil con barra inferior (`bnav-bar`).
2. **Atención Omnicanal WhatsApp Integrada (Evolution API):**
   - Vista en vivo tipo WhatsApp Web dentro del panel (`v-chat`) sin depender de cambiar de ventana.
   - **Control Humano (Takeover):** La doctora o su asistente pueden tomar el control de un chat y pausar al bot automáticamente para ese paciente.
   - **Watchdog cada 3 minutos:** Reconexión automática ante caídas de sesión.
3. **Agente IA con Resiliencia Multi-Proveedor y Anti-Colisiones:**
   - Cadena de fallback automática **Groq → Cerebras → Cola de reintentos**.
   - **Cupos temporales (`cupos_temporales`)**: bloqueo de 10 minutos mientras el paciente confirma para evitar doble agendamiento.
   - **Recordatorios automáticos 24h antes** (`recordatorios.js`) con confirmación directa desde WhatsApp (`"confirmar"` / `"1"`).
4. **Respaldo Clínico y Sincronización Google Workspace:**
   - Carpeta automática por paciente en Google Drive, eventos en Google Calendar con verificación `freebusy`, y sincronización con Google Contacts.
   - **Auditoría Clínica (`auditoria_clinica`)**: bitácora inalterable de creación, edición y consulta de expedientes, citas y récipes.
5. **Generador Vectorial de Récipes en Alta Resolución:**
   - Renderizado Canvas de `1200x1850 px` con hoja de **Récipe (Rp.)** y hoja de **Indicaciones**, exportación PNG/PDF y envío directo por WhatsApp.

---

## 2. Mejores prácticas investigadas en software de Psiquiatría

De la comparativa con plataformas especializadas en psiquiatría y salud mental se incorporan los siguientes pilares:

| Característica del Mercado | Implementación en Gestión de Consultas Psiquiátricas |
| :--- | :--- |
| **1. Bitácora Clínica Evolutiva y Longitudinal** *(IA Clini, MyPsicoAgenda)* | Sustituye por completo al odontograma. Cada visita guarda motivo, diagnóstico (CIE-10/DSM-5), bitácora narrativa detallada de la sesión, evolución y plan terapéutico. |
| **2. Examen del Estado Mental (MSE) Estructurado** *(Historamed)* | Formulario rápido integrado en cada visita: Apariencia y actitud, Conciencia/Orientación, Afecto y Ánimo, Curso/Contenido del pensamiento, Sensopercepción, Cognición/Memoria, Juicio/Insight y **Nivel de Riesgo (suicida/autoagresión)** con alerta visual. |
| **3. Escalas Psicométricas Validadas (PHQ-9 y GAD-7)** *(Historamed, Doctoc)* | Calculadoras integradas dentro de la consulta y ficha del paciente para evaluar **Depresión (PHQ-9, 0–27 pts)** y **Ansiedad Generalizada (GAD-7, 0–21 pts)** con clasificación automática de severidad y registro histórico para medir respuesta al tratamiento. |
| **4. Manejo Seguro de Psicofármacos y Recetas** *(IA Clini, Klinikare)* | Historial farmacológico longitudinal, atajos rápidos por familia terapéutica (ISRS, ansiolíticos, estabilizadores, hipnóticos) y **alerta normativa para medicamentos psicotrópicos / controlados** que requieren récipe físico especial. |
| **5. Reducción de Inasistencias y Tipos de Sesión Diferenciados** *(AgendaPro, Pabau)* | Duraciones adaptadas a psiquiatría (ej. Primera vez 60 min, Control 45 min, Psicoterapia 50 min, Teleconsulta 45 min) + recordatorios automáticos por WhatsApp. |
| **6. Confidencialidad y Control de Acceso** *(MyPsicoAgenda)* | Protección de `/api/*` con Bearer Token, auditoría de accesos y separación de notas privadas internas del consultorio. |

---

## 3. Innovación específica solicitada: Motor de Respuestas Automáticas (FAQ sin IA)

A diferencia de bots que envían cada saludo o pregunta simple al LLM (consumiendo cuota de tokens y agregando latencia):
- El panel incluye una tabla editable **`respuestas_automaticas`** administrable desde **Configuración → Respuestas Automáticas (Sin IA)**.
- Cuando un paciente pregunta por **ubicación del consultorio**, **costo de la consulta**, **horario de atención**, **modalidad (presencial / online)**, **métodos de pago** o **requisitos de primera consulta**, el servidor responde de forma determinística en **< 5 ms** usando la plantilla guardada en BD (con variables vivas como `{costo_consulta}`, `{clinica_direccion}`, `{horario}`).
- El consumo de tokens de IA para preguntas frecuentes es **0**, reservando la IA exclusivamente para agendamiento conversacional, consulta de disponibilidad, historia o atención empática compleja.
