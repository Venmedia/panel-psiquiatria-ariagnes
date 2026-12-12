# Evolution API v2 Local (Windows + Docker Desktop)

Este directorio contiene todo lo necesario para levantar **Evolution API v2** + **PostgreSQL** + **Redis** localmente en el puerto `8095`, ya configurado para comunicarse con el panel psiquiátrico (`http://localhost:6548`).

## Requisitos previos (1 sola vez)
1. Instalar **Docker Desktop for Windows** (ya tienes **WSL 2** activo en este equipo).
   - Descarga oficial: https://www.docker.com/products/docker-desktop/
   - O desde PowerShell (con permisos de administrador):
     ```powershell
     winget install -e --id Docker.DockerDesktop
     ```
2. Abrir **Docker Desktop** y esperar a que indique `Engine running`.

## Levantar Evolution API localmente
En PowerShell, dentro de esta carpeta (`evolution-local`):

```powershell
cd C:\Users\USER\.gemini\antigravity\scratch\gestion-consultas-psiquiatricas\evolution-local
docker compose up -d
```

Verificar que los 3 contenedores (`evolution_api`, `evolution-db`, `evolution-redis`) estén `healthy` / `running`:

```powershell
docker compose ps
```

## Conectar tu número SIM de prueba desde el panel
1. Abre **http://localhost:6548** -> pestaña **Configuración** -> sección **Estado de Conexiones**.
2. En **WhatsApp (Evolution API)** pulsa **📲 Escanear QR**.
3. Abre WhatsApp en tu teléfono con la **SIM física de prueba**, ve a **Dispositivos vinculados → Vincular un dispositivo** y escanea el QR.
4. En unos segundos cambiará a **Conectado (`psiquiatria_ariagnes`) ✓**.

> **Nota:** Las credenciales de prueba local ya están emparejadas entre `docker-compose.yml` y el archivo `.env` del panel (`EVOLUTION_API_KEY=psiquiatria_local_evo_2026`, `EVOLUTION_INSTANCE=psiquiatria_ariagnes`).

## Detener o limpiar contenedores al terminar
- Pausar sin perder sesión QR:
  ```powershell
  docker compose stop
  ```
- Volver a encender:
  ```powershell
  docker compose start
  ```
- Eliminar contenedores manteniendo volúmenes o borrando todo (`-v`):
  ```powershell
  docker compose down -v
  ```
