# ⚙️ ARQUITECTURA Y MÓDULOS — GESTIÓN DE CONSULTAS PSIQUIÁTRICAS

## 1. Estructura de Directorios

```text
gestion-consultas-psiquiatricas/
├── server/
│   ├── index.js                     # Servidor Express, seguridad, watchdogs y schedulers
│   ├── db.js                        # Esquema SQLite (node:sqlite WAL), migraciones y seed psiquiátrico
│   ├── pdf.js                       # Generador binario de PDFs clínicos
│   ├── reportes.js                  # Informes de visita y respaldo maestro en Markdown/PDF
│   ├── routes/
│   │   ├── agente_ia.js             # Motor híbrido: Pre-procesador FAQ sin IA + Agente PsicoBot
│   │   ├── faq.js                   # CRUD y simulador de Respuestas Automáticas (Sin IA)
│   │   ├── citas.js                 # Agendamiento, validación de horarios y Google Calendar
│   │   ├── pacientes.js             # Expedientes, anamnesis psiquiátrica, escalas y Drive
│   │   ├── visitas.js               # Bitácora de atención, Examen Mental (MSE) y PHQ-9/GAD-7
│   │   ├── recipes.js               # Emisión, guardado y envío WA de récipes e indicaciones
│   │   ├── tratamientos.js          # Catálogo de Tipos de Consulta y Servicios Psiquiátricos
│   │   ├── presupuestos.js          # Presupuestos / planes de tratamiento y recibos
│   │   ├── agenda.js                # Libreta de contactos WhatsApp
│   │   ├── whatsapp.js              # Webhook Evolution API + SSE tiempo real
│   │   ├── google.js                # OAuth2 Calendar, Drive y Contacts
│   │   ├── recordatorios.js         # Scheduler automático 24h antes
│   │   ├── doctores.js              # Ficha de la Dra. Ariagnes Corona (especialista única)
│   │   ├── config.js                # Configuración general, prompt e identidad
│   │   ├── sync.js                  # Payload maestro inicial /api/sync
│   │   ├── sync_global.js           # Sincronizador periódico Calendar/Drive/WA
│   │   ├── reportes.js              # Auditoría clínica y descargas PDF
│   │   └── auth.js                  # Login, tokens Bearer y gestión de usuarios
│   └── services/
│       ├── historia_service.js      # Generación de HTML/PDF de historia y bitácoras psiquiátricas
│       ├── audit_service.js         # Registro de auditoría clínica
│       ├── chatControlService.js    # Control Bot vs Humano por conversación
│       ├── pacienteService.js       # Normalización telefónica e identificación rápida
│       └── whatsappService.js       # Cliente HTTP Evolution API
├── public/
│   ├── index.html                   # SPA principal (Tema clínico oscuro/claro)
│   ├── login.html                   # Acceso seguro al panel
│   ├── css/                         # Estilos modulares (base, layout, agenda, whatsapp, pacientes, components)
│   └── js/
│       ├── state.js                 # Estado global (Dra. Ariagnes Corona, horarios, clínica)
│       ├── sync.js                  # Sincronización /api/sync y actualización dinámica de UI
│       ├── app.js                   # Ciclo de vida inicial y validaciones
│       ├── shell.js                 # Navegación y utilidades de vista
│       ├── recipes.js               # Canvas vectorial 1200x1850 (Rp. e Indicaciones Dra. Ariagnes Corona)
│       ├── api.js / api-bindings.js # Cliente REST + guardado de visitas, MSE y escalas
│       └── views/
│           ├── citas.js             # Dashboard Hoy, Calendario y atención de citas
│           ├── pacientes.js         # Lista, ficha psiquiátrica, anamnesis y gráfico/historial PHQ-9/GAD-7
│           ├── visitas.js           # Bitácora de atención, Examen Mental (MSE) y escalas en consulta
│           ├── tratamientos.js      # Catálogo de tipos de consulta psiquiátrica
│           ├── presupuestos.js      # Planes y cotizaciones de atención
│           ├── agenda.js            # Agenda telefónica WhatsApp
│           ├── whatsapp.js          # Chat en vivo Evolution API
│           ├── configuracion.js     # Identidad, Dra. Corona, Motor FAQ sin IA, Bot y Conexiones
│           └── reportes.js          # KPIs, auditoría y usuarios
└── DOCUMENTACION/                   # Documentación oficial del sistema
```

---

## 2. Base de Datos SQLite (Nuevas Tablas y Adaptaciones)

Además de las tablas heredadas de Clinident (`pacientes`, `citas`, `visitas`, `visita_adjuntos`, `tratamientos`, `recipes`, `mensajes_wa`, `contactos_wa`, `cupos_temporales`, `urgencias`, `recordatorios`, `configuracion`, `presupuestos`, `auditoria_clinica`, `usuarios`, `doctores`), se incorporan:

1. **`respuestas_automaticas`** (Motor FAQ sin IA):
   - `id`, `clave` (única), `titulo`, `palabras_clave` (separadas por coma), `respuesta` (soporta variables `{clinica_nombre}`, `{clinica_direccion}`, `{clinica_ciudad}`, `{clinica_telefono}`, `{costo_consulta}`, `{horario}`, `{doctora}`), `prioridad`, `activo`, `usos`, `created_at`, `updated_at`.
2. **`escalas_psicometricas`**:
   - `id`, `paciente_id`, `visita_id`, `escala` (`PHQ-9` | `GAD-7`), `puntaje`, `severidad`, `respuestas_json`, `fecha`, `observaciones`, `created_at`.
3. **Campos psiquiátricos en `pacientes` y `visitas`**:
   - `pacientes`: `antecedentes_psiquiatricos`, `antecedentes_familiares`, `historia_farmacologica`, `red_apoyo`, `contacto_emergencia`.
   - `visitas`: `examen_mental` (JSON con los 8 dominios del MSE), `plan_terapeutico`, `nivel_riesgo`, `escalas_resumen`.

---

## 3. Flujo del Bot de WhatsApp (Híbrido: FAQ Determinístico + IA)

```mermaid
flowchart TD
    A[Mensaje entrante WhatsApp] --> B{¿Bot global ON y chat en modo Bot?}
    B -- No --> Z[Pausa: atiende Dra./Asistente]
    B -- Sí --> C{¿Confirmación rápida '1' / 'confirmo'?}
    C -- Sí --> D[Confirma cita pendiente en BD y responde]
    C -- No --> E{¿Tiene intención de cita/reagendar/cancelar/urgencia?}
    E -- No --> F[Evaluar Motor FAQ sin IA: respuestas_automaticas]
    F -- Coincide --> G[Responder al instante con plantilla BD - 0 tokens IA]
    F -- No coincide --> H[Agente PsicoBot IA: Groq -> Cerebras]
    E -- Sí --> H
    H --> I[Tool Calling: disponibilidad, paciente, cupo temporal, agendar_cita]
```

---

## 4. Despliegue en Producción (Futuro)

El proyecto opera 100% localmente en la fase de desarrollo sin alterar ningún servidor remoto. Cuando esté listo para pasar a producción:
1. Subir la carpeta limpia (excluyendo `.db` de pruebas) al VPS Linux con Node.js 22/24.
2. Configurar `.env` con las credenciales reales de Groq/Cerebras, Evolution API (instancia dedicada para Dra. Ariagnes Corona) y Google OAuth.
3. Iniciar con `pm2 start server/index.js --name "psiquiatria-ariagnes"` detrás de Nginx con HTTPS (Let's Encrypt).
