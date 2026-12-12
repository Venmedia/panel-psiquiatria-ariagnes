#!/bin/bash

# ==============================================================================
# 🦷 PANEL CLÍNICO ODONTOLÓGICO - INSTALADOR GUIADO AUTOMATIZADO
# Soporte para Cualquier Clínica, Doctores Dinámicos y Multi-Instancia VPS
# ==============================================================================

set -e

# Colores de Terminal
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m' # No Color

clear
echo -e "${CYAN}${BOLD}"
echo "========================================================================"
echo "    🦷  ASISTENTE UNIVERSAL DE INSTALACIÓN - PANEL ODONTOLÓGICO        "
echo "    Multi-Clínica · Marca Blanca · Doctores Dinámicos · WhatsApp IA    "
echo "========================================================================"
echo -e "${NC}\n"

# 1. Verificar Permisos de ROOT
if [ "$EUID" -ne 0 ]; then
  echo -e "${RED}❌ Error: Este script debe ejecutarse con privilegios de root.${NC}"
  echo -e "Por favor, ejecuta: ${YELLOW}sudo ./install.sh${NC}\n"
  exit 1
fi

# Funciones Auxiliares de Lectura Interactiva
prompt_with_default() {
    local prompt_msg=$1
    local var_name=$2
    local default_val=$3
    local help_msg=$4

    while true; do
        if [ -n "$default_val" ]; then
            echo -e "${YELLOW}${prompt_msg}${NC} ${CYAN}[Por defecto: ${default_val}]${NC}"
        else
            echo -e "${YELLOW}${prompt_msg}${NC}"
        fi
        read -p "(Presiona Enter para valor por defecto, o 'H' para ayuda): " input
        if [ "$input" = "H" ] || [ "$input" = "h" ]; then
            echo -e "\n${BLUE}ℹ️  AYUDA:${NC} ${help_msg}\n"
        elif [ -z "$input" ]; then
            eval $var_name="'$default_val'"
            break
        else
            eval $var_name="'$input'"
            break
        fi
    done
}

prompt_required() {
    local prompt_msg=$1
    local var_name=$2
    local help_msg=$3

    while true; do
        echo -e "${YELLOW}${prompt_msg}${NC}"
        read -p "(Escribe 'H' para ayuda, o introduce el valor): " input
        if [ "$input" = "H" ] || [ "$input" = "h" ]; then
            echo -e "\n${BLUE}ℹ️  AYUDA:${NC} ${help_msg}\n"
        elif [ -z "$input" ]; then
            echo -e "${RED}⚠️  Este campo no puede estar vacío.${NC}\n"
        else
            eval $var_name="'$input'"
            break
        fi
    done
}

# ------------------------------------------------------------------------------
# FASE 1: IDENTIDAD DE LA CLÍNICA
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}📌 PASO 1: IDENTIDAD DEL CONSULTORIO / CLÍNICA${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"

prompt_with_default "1.1 Nombre de la Clínica / Consultorio" "CLINIC_NAME" "Consultorio Odontológico" "El nombre comercial de la clínica que aparecerá en el panel, WhatsApp y récipes."
prompt_with_default "1.2 Eslogan o Subtítulo" "CLINIC_SUBTITLE" "Especialidades Odontológicas" "Frase descriptiva o especialidad que acompaña al nombre en el membrete."
prompt_with_default "1.3 Ciudad / Sede" "CLINIC_CITY" "Caracas" "Ciudad donde opera la clínica (ej: Caracas, Maturín, Bogotá, Madrid)."
prompt_with_default "1.4 Dirección Completa" "CLINIC_ADDRESS" "Centro Médico Odontológico" "Dirección física que aparecerá en los récipes e indicaciones médicas."
prompt_with_default "1.5 Teléfono Principal del Consultorio" "CLINIC_PHONE" "+58 424 000 0000" "Número general de contacto del consultorio para llamadas de pacientes."
prompt_with_default "1.6 Símbolo de Moneda" "CLINIC_CURRENCY" "$" "Símbolo monetario usado para presupuestos y procedimientos (ej: $, Bs, COP, €)."

# ------------------------------------------------------------------------------
# FASE 2: PLANTEL MÉDICO / DOCTORES
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}👨‍⚕️ PASO 2: DOCTOR(ES) DEL CONSULTORIO${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"

prompt_with_default "2.1 ¿Cuántos doctores deseas configurar inicialmente?" "NUM_DOCS" "1" "Introduce 1 o 2. Podrás agregar o editar más doctores en cualquier momento desde el panel."

echo -e "\n${CYAN}--- Datos del Doctor 1 ---${NC}"
prompt_required "Nombre Completo del Doctor 1 (ej: Dra. Laura Pérez)" "DOC1_NAME" "Nombre y apellido del profesional que figurará en las recetas y firma."
prompt_with_default "Nombre Corto para Botones (ej: Dra. Laura)" "DOC1_SHORT" "$(echo "$DOC1_NAME" | awk '{print $1" "$2}')" "Nombre compacto para la agenda y la vista móvil."
prompt_with_default "Especialidad" "DOC1_SPECIALTY" "Odontología General" "Especialidad odontológica principal (ej: Ortodoncia, Estética, Cirugía)."
prompt_with_default "Teléfono WhatsApp (solo dígitos, con código país)" "DOC1_PHONE" "584140000001" "Número de WhatsApp del doctor para recibir notificaciones de citas y urgencias."
prompt_with_default "Colegio Odontológico (Matrícula)" "DOC1_COLEGIO" "COV-00000" "Número de registro profesional para imprimir en el récipe médico."
prompt_with_default "RIF / Identificación Fiscal" "DOC1_RIF" "V-00000000-0" "Documento de identificación fiscal para los documentos oficiales."
prompt_with_default "Color en la Agenda (Hexadecimal)" "DOC1_COLOR" "#00d4ff" "Color distintivo para identificar las citas de este doctor en el calendario."

DOC2_NAME=""
if [ "$NUM_DOCS" = "2" ]; then
    echo -e "\n${CYAN}--- Datos del Doctor 2 ---${NC}"
    prompt_required "Nombre Completo del Doctor 2 (ej: Dr. Carlos Mendoza)" "DOC2_NAME" "Nombre del segundo profesional del consultorio."
    prompt_with_default "Nombre Corto para Botones (ej: Dr. Carlos)" "DOC2_SHORT" "$(echo "$DOC2_NAME" | awk '{print $1" "$2}')" "Nombre compacto."
    prompt_with_default "Especialidad" "DOC2_SPECIALTY" "Cirugía y Rehabilitación Oral" "Especialidad."
    prompt_with_default "Teléfono WhatsApp (solo dígitos)" "DOC2_PHONE" "584140000002" "WhatsApp del segundo doctor."
    prompt_with_default "Colegio Odontológico" "DOC2_COLEGIO" "COV-00001" "Matrícula."
    prompt_with_default "RIF / Identificación Fiscal" "DOC2_RIF" "V-00000000-1" "RIF."
    prompt_with_default "Color en la Agenda (Hexadecimal)" "DOC2_COLOR" "#00e676" "Color para las citas del doctor 2."
fi

# ------------------------------------------------------------------------------
# FASE 3: RED, PUERTO Y MULTI-INSTANCIA
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}🌐 PASO 3: CONFIGURACIÓN DE RED Y MULTI-INSTANCIA${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"

# Detección de IP Pública
PUBLIC_IP=$(curl -s -m 5 https://ifconfig.me || curl -s -m 5 https://api.ipify.org || echo "127.0.0.1")

prompt_with_default "3.1 Puerto local para este panel" "APP_PORT" "6547" "Puerto HTTP interno. Si instalas dos clínicas en el mismo VPS, usa 6547 para la primera y 6548 para la segunda."

CLEAN_INSTANCE_NAME=$(echo "$CLINIC_NAME" | tr '[:upper:]' '[:lower:]' | tr -cd '[:alnum:]' | cut -c1-15)
[ -z "$CLEAN_INSTANCE_NAME" ] && CLEAN_INSTANCE_NAME="consultorio"
prompt_with_default "3.2 Nombre del proceso PM2" "PM2_NAME" "$CLEAN_INSTANCE_NAME" "Nombre único para gestionar este proceso en PM2 (ej: clinica1, clinica2)."

prompt_with_default "3.3 Nombre del archivo de Base de Datos SQLite" "DB_FILE_NAME" "$CLEAN_INSTANCE_NAME" "Nombre del archivo .db dentro de data/ (ej: clinica1 -> data/clinica1.db)."

# ------------------------------------------------------------------------------
# FASE 4: DOMINIO WEB Y SSL AUTOMÁTICO (NGINX + CERTBOT)
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}🔒 PASO 4: DOMINIO WEB Y CERTIFICADO SSL (HTTPS)${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"

read -p "¿Deseas configurar un dominio o subdominio con Nginx y SSL gratuito? [Y/n]: " CONFIG_DOMAIN
CONFIG_DOMAIN=${CONFIG_DOMAIN:-Y}

DOMAIN_NAME=""
SSL_EMAIL=""
if [[ "$CONFIG_DOMAIN" =~ ^[Yy]$ ]]; then
    prompt_required "Introduce tu Dominio o Subdominio (ej: clinica1.midominio.com)" "DOMAIN_NAME" "El dominio debe apuntar vía registro A a la IP pública de este servidor ($PUBLIC_IP)."
    prompt_required "Correo electrónico para Let's Encrypt (Avisos de renovación SSL)" "SSL_EMAIL" "Email válido para certbot."
    APP_URL="https://$DOMAIN_NAME"
else
    APP_URL="http://${PUBLIC_IP}:${APP_PORT}"
fi

# ------------------------------------------------------------------------------
# FASE 5: ADMINISTRADOR DEL SISTEMA
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}👤 PASO 5: CUENTA ADMINISTRADOR INICIAL${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"

prompt_with_default "5.1 Usuario de acceso al panel" "ADMIN_USER" "admin" "Usuario para iniciar sesión en la web."
prompt_with_default "5.2 Contraseña de acceso" "ADMIN_PASS" "admin123" "Contraseña del usuario administrador. Podrás cambiarla luego en Configuración."

# ------------------------------------------------------------------------------
# FASE 6: WHATSAPP (EVOLUTION API)
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}💬 PASO 6: INTEGRACIÓN DE WHATSAPP (EVOLUTION API)${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"

read -p "¿Deseas instalar Evolution API localmente usando Docker? (Recomendado) [Y/n]: " INSTALL_EVO
INSTALL_EVO=${INSTALL_EVO:-Y}

EVO_INSTANCE="instancia_${CLEAN_INSTANCE_NAME}"
if [[ "$INSTALL_EVO" =~ ^[Yy]$ ]]; then
    EVO_GLOBAL_KEY=$(head /dev/urandom | tr -dc A-Za-z0-9 | head -c 32 || echo "ClaveSeguraEvolution2026")
    EVO_PORT="8095"
    EVO_URL="http://127.0.0.1:${EVO_PORT}"
    echo -e "${GREEN}✓ Se generó una API Key segura automáticamente para Evolution API.${NC}"
else
    prompt_with_default "URL de tu Evolution API externa" "EVO_URL" "http://127.0.0.1:8095" "Dirección base donde corre Evolution API."
    prompt_required "Global API Key de tu Evolution API" "EVO_GLOBAL_KEY" "Clave configurada en Evolution."
    prompt_with_default "Nombre de instancia de WhatsApp" "EVO_INSTANCE" "instancia_${CLEAN_INSTANCE_NAME}" "Nombre único para esta clínica en Evolution."
fi

# ------------------------------------------------------------------------------
# FASE 7: AGENTE IA Y SERVICIOS GOOGLE (OPCIONALES)
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}🤖 PASO 7: CLAVES DE INTELIGENCIA ARTIFICIAL Y GOOGLE (OPCIONALES)${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"

prompt_with_default "7.1 Groq API Key para el Asistente IA (Dejar vacío si se agregará luego)" "GROQ_KEY" "" "Clave de https://console.groq.com (empieza por gsk_...)."
prompt_with_default "7.2 Cerebras API Key (Opcional para fallback)" "CEREBRAS_KEY" "" "Clave de https://cloud.cerebras.ai (empieza por csk_...)."
prompt_with_default "7.3 Google OAuth Client ID (Opcional para Drive y Calendar)" "GOOGLE_CLIENT_ID" "" "Client ID de Google Cloud Console."
prompt_with_default "7.4 Google OAuth Client Secret (Opcional)" "GOOGLE_CLIENT_SECRET" "" "Client Secret de Google Cloud Console."

# ------------------------------------------------------------------------------
# FASE 8: CONTENIDO INICIAL DE LA BASE DE DATOS
# ------------------------------------------------------------------------------
echo -e "\n${BLUE}${BOLD}📦 PASO 8: CONTENIDO DE LA BASE DE DATOS${NC}"
echo -e "${BLUE}------------------------------------------------------------------------${NC}"
echo -e "${YELLOW}¿Qué tipo de base de datos deseas inicializar?${NC}"
echo "1) Consultorio Limpio (Producción: 0 pacientes ficticios, lista para trabajar) [Recomendado]"
echo "2) Base de datos con pacientes de prueba (Para demostraciones o práctica)"
read -p "Selecciona una opción [1/2, por defecto 1]: " TIPO_BD
TIPO_BD=${TIPO_BD:-1}

SEED_SAMPLE="false"
if [ "$TIPO_BD" = "2" ]; then
    SEED_SAMPLE="true"
fi

# ==============================================================================
# EJECUCIÓN DE LA INSTALACIÓN
# ==============================================================================
clear
echo -e "${CYAN}${BOLD}"
echo "========================================================================"
echo "    🚀  INICIANDO INSTALACIÓN Y CONFIGURACIÓN DEL SERVIDOR              "
echo "========================================================================"
echo -e "${NC}\n"

# 1. Dependencias del Sistema
echo -e "${BLUE}[1/7] Instalando paquetes del sistema (Node.js, Git, SQLite, Nginx, Certbot)...${NC}"
apt-get update -qq
apt-get install -y -qq curl git sqlite3 nginx certbot python3-certbot-nginx build-essential

# Instalar Node.js v20 si no existe
if ! command -v node &> /dev/null; then
    echo "Instalando Node.js v20..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
fi

# Instalar PM2 globalmente si no existe
if ! command -v pm2 &> /dev/null; then
    echo "Instalando PM2..."
    npm install -g pm2
fi

# Instalar Docker si se requiere Evolution API
if [[ "$INSTALL_EVO" =~ ^[Yy]$ ]] && ! command -v docker &> /dev/null; then
    echo "Instalando Docker y Docker Compose..."
    curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
    sh /tmp/get-docker.sh
    apt-get install -y docker-compose-plugin
fi

# 2. Configuración del Directorio y Variables de Entorno
echo -e "\n${BLUE}[2/7] Generando archivo de configuración (.env)...${NC}"
PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$PROJECT_DIR"

# Generar clave JWT segura
JWT_SECRET=$(head /dev/urandom | tr -dc A-Za-z0-9 | head -c 48 || echo "SecretTokenOdonto2026JWTSuperSecure")

cat > .env <<EOL
# Configuración del Panel Odontológico
PORT=$APP_PORT
FRONTEND_URL=$APP_URL
JWT_SECRET=$JWT_SECRET

# Identidad de la Clínica
CLINIC_NAME=$CLINIC_NAME
CLINIC_SUBTITLE=$CLINIC_SUBTITLE
CLINIC_CITY=$CLINIC_CITY
CLINIC_ADDRESS=$CLINIC_ADDRESS
CLINIC_PHONE=$CLINIC_PHONE
CLINIC_CURRENCY=$CLINIC_CURRENCY

# Base de Datos
DB_NAME=$DB_FILE_NAME
SEED_SAMPLE_DATA=$SEED_SAMPLE

# Credenciales Administrador
PANEL_USER=$ADMIN_USER
PANEL_PASSWORD=$ADMIN_PASS

# WhatsApp / Evolution API
EVOLUTION_BASE_URL=$EVO_URL
EVOLUTION_API_KEY=$EVO_GLOBAL_KEY
EVOLUTION_INSTANCE=$EVO_INSTANCE

# Doctor 1
DOCTOR_1_ID=doc1
DOCTOR_1_NAME=$DOC1_NAME
DOCTOR_1_SHORT=$DOC1_SHORT
DOCTOR_1_SPECIALTY=$DOC1_SPECIALTY
DOCTOR_1_PHONE=$DOC1_PHONE
DOCTOR_1_COLOR=$DOC1_COLOR
DOCTOR_1_COLEGIO=$DOC1_COLEGIO
DOCTOR_1_RIF=$DOC1_RIF
EOL

if [ -n "$DOC2_NAME" ]; then
cat >> .env <<EOL

# Doctor 2
DOCTOR_2_ID=doc2
DOCTOR_2_NAME=$DOC2_NAME
DOCTOR_2_SHORT=$DOC2_SHORT
DOCTOR_2_SPECIALTY=$DOC2_SPECIALTY
DOCTOR_2_PHONE=$DOC2_PHONE
DOCTOR_2_COLOR=$DOC2_COLOR
DOCTOR_2_COLEGIO=$DOC2_COLEGIO
DOCTOR_2_RIF=$DOC2_RIF
EOL
fi

if [ -n "$GOOGLE_CLIENT_ID" ]; then
cat >> .env <<EOL

# Google Cloud OAuth
GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET=$GOOGLE_CLIENT_SECRET
GOOGLE_REDIRECT_URI=$APP_URL/api/google/callback
EOL
fi

# 3. Instalación de Dependencias Node
echo -e "\n${BLUE}[3/7] Instalando librerías de Node.js (npm install)...${NC}"
npm install --omit=dev --loglevel=error

# 4. Inicialización y Aprovisionamiento de SQLite
echo -e "\n${BLUE}[4/7] Inicializando base de datos SQLite ($DB_FILE_NAME)...${NC}"
mkdir -p data

node -e "
require('dotenv').config();
const db = require('./server/db');
console.log('✓ Tablas y migraciones creadas correctamente.');

// Asegurar valores en tabla configuracion
const setCfg = (k, v) => db.prepare('INSERT OR REPLACE INTO configuracion (clave, valor) VALUES (?, ?)').run(k, String(v));
setCfg('clinica_nombre', process.env.CLINIC_NAME || '');
setCfg('clinica_subtitulo', process.env.CLINIC_SUBTITLE || '');
setCfg('clinica_ciudad', process.env.CLINIC_CITY || '');
setCfg('clinica_direccion', process.env.CLINIC_ADDRESS || '');
setCfg('clinica_telefono', process.env.CLINIC_PHONE || '');
setCfg('clinica_moneda', process.env.CLINIC_CURRENCY || '$');
setCfg('clinic_wa', process.env.CLINIC_PHONE ? process.env.CLINIC_PHONE.replace(/\\D/g,'') : '');

if ('$GROQ_KEY') {
  setCfg('groq_key', '$GROQ_KEY');
  setCfg('groq_model', 'llama-3.3-70b-versatile');
}
if ('$CEREBRAS_KEY') {
  setCfg('cerebras_key', '$CEREBRAS_KEY');
}

console.log('✓ Configuración inicial de la clínica inyectada con éxito.');
"

# 5. Despliegue de Evolution API con Docker (Si se seleccionó)
if [[ "$INSTALL_EVO" =~ ^[Yy]$ ]]; then
    echo -e "\n${BLUE}[5/7] Configurando e iniciando contenedor de Evolution API...${NC}"
    mkdir -p evolution
    cat > evolution/docker-compose.yml <<EOL
version: '3.3'
services:
  evolution-api:
    image: evoapicloud/evolution-api:latest
    container_name: evolution-${CLEAN_INSTANCE_NAME}
    restart: always
    ports:
      - "${EVO_PORT}:8080"
    environment:
      - SERVER_URL=$APP_URL
      - AUTHENTICATION_API_KEY=$EVO_GLOBAL_KEY
      - DATABASE_PROVIDER=postgresql
      - DATABASE_CONNECTION_URI=postgresql://postgres:pass${CLEAN_INSTANCE_NAME}@db-${CLEAN_INSTANCE_NAME}:5432/evolution?schema=public
    depends_on:
      - db-${CLEAN_INSTANCE_NAME}
  db-${CLEAN_INSTANCE_NAME}:
    image: postgres:15
    container_name: db-evolution-${CLEAN_INSTANCE_NAME}
    restart: always
    environment:
      - POSTGRES_USER=postgres
      - POSTGRES_PASSWORD=pass${CLEAN_INSTANCE_NAME}
      - POSTGRES_DB=evolution
    volumes:
      - ./data_postgres:/var/lib/postgresql/data
EOL

    cd evolution
    docker compose up -d
    cd ..
    echo -e "${GREEN}✓ Contenedor Evolution API iniciado en el puerto ${EVO_PORT}.${NC}"
fi

# 6. Configuración de Nginx y Certificado SSL Let's Encrypt
if [ -n "$DOMAIN_NAME" ]; then
    echo -e "\n${BLUE}[6/7] Configurando Nginx Reverse Proxy y Certificado SSL...${NC}"
    NGINX_CONF="/etc/nginx/sites-available/$DOMAIN_NAME"
    cat > "$NGINX_CONF" <<EOL
server {
    listen 80;
    server_name $DOMAIN_NAME;

    client_max_body_size 50M;

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOL
    ln -sf "$NGINX_CONF" "/etc/nginx/sites-enabled/$DOMAIN_NAME"
    nginx -t && systemctl reload nginx

    echo "Emitiendo certificado SSL con Let's Encrypt..."
    certbot --nginx -d "$DOMAIN_NAME" --non-interactive --agree-tos -m "$SSL_EMAIL" --redirect || {
        echo -e "${YELLOW}⚠️  Aviso: No se pudo emitir el certificado SSL automáticamente.${NC}"
        echo -e "${YELLOW}Verifica que el registro DNS A de $DOMAIN_NAME apunte a $PUBLIC_IP y corre: certbot --nginx -d $DOMAIN_NAME${NC}"
    }
fi

# 7. Inicio del Proceso con PM2
echo -e "\n${BLUE}[7/7] Registrando e iniciando la aplicación con PM2...${NC}"
pm2 delete "$PM2_NAME" 2>/dev/null || true
pm2 start server/index.js --name "$PM2_NAME"
pm2 save
pm2 startup | tail -n 1 | bash 2>/dev/null || true

# ==============================================================================
# RESUMEN FINAL
# ==============================================================================
clear
echo -e "${GREEN}${BOLD}"
echo "========================================================================"
echo "    🎉 ¡INSTALACIÓN COMPLETADA EXITOSAMENTE!                            "
echo "========================================================================"
echo -e "${NC}\n"

echo -e "🏥 ${BOLD}Clínica:${NC} ${CYAN}$CLINIC_NAME ($CLINIC_CITY)${NC}"
echo -e "👨‍⚕️ ${BOLD}Doctor Principal:${NC} ${CYAN}$DOC1_NAME ($DOC1_SPECIALTY)${NC}"
[ -n "$DOC2_NAME" ] && echo -e "👨‍⚕️ ${BOLD}Doctor Secundario:${NC} ${CYAN}$DOC2_NAME ($DOC2_SPECIALTY)${NC}"
echo -e "🌐 ${BOLD}Enlace de Acceso:${NC} ${GREEN}$APP_URL${NC}"
echo -e "🔑 ${BOLD}Usuario Administrador:${NC} ${YELLOW}$ADMIN_USER${NC}"
echo -e "🔒 ${BOLD}Contraseña Administrador:${NC} ${YELLOW}$ADMIN_PASS${NC}"
echo -e "📊 ${BOLD}Base de Datos:${NC} ${CYAN}data/${DB_FILE_NAME}.db${NC}"
echo -e "⚙️  ${BOLD}Proceso PM2:${NC} ${CYAN}$PM2_NAME (Puerto: $APP_PORT)${NC}"
if [[ "$INSTALL_EVO" =~ ^[Yy]$ ]]; then
    echo -e "💬 ${BOLD}WhatsApp Evolution:${NC} ${CYAN}$EVO_URL (Instancia: $EVO_INSTANCE)${NC}"
fi

echo -e "\n${BLUE}${BOLD}📌 PRÓXIMOS PASOS RECOMENDADOS:${NC}"
echo -e "1. Ingresa a ${GREEN}$APP_URL${NC} con tus credenciales."
echo -e "2. Ve a ${BOLD}Configuración -> Conexiones WhatsApp${NC} y haz clic en ${BOLD}Escanear QR${NC} para vincular el número de WhatsApp de la clínica."
echo -e "3. Para instalar otra clínica en este mismo VPS (para tu otra amiga):"
echo -e "   - Clona o copia esta carpeta a otro directorio (ej: /var/www/clinica2/)."
echo -e "   - Ejecuta ${YELLOW}sudo ./install.sh${NC} seleccionando otro puerto (ej: ${CYAN}6548${NC}) y otro subdominio."
echo -e "\n========================================================================\n"
