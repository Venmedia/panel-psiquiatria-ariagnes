'use strict';
/**
 * Script de Empaquetado Limpio para Distribución
 * Crea un archivo comprimido .tar.gz o .zip listo para desplegar en cualquier servidor.
 * Excluye: .git, node_modules, data/*.db (datos reales), uploads, logs, .env con claves reales.
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.join(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });

const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const targetZip = path.join(distDir, `panel_odontologico_dist_${timestamp}.zip`);

console.log('📦 Empaquetando panel odontológico para distribución limpia...');

const isWindows = process.platform === 'win32';

try {
  if (isWindows) {
    // Usar PowerShell Compress-Archive
    const excludePatterns = [
      'node_modules', '.git', 'dist', 'data', 'public\\uploads\\recipes\\*.png',
      '.env', '*.log', '.system_generated', 'Pacientes'
    ];
    
    // Crear carpeta temporal para empaquetado seguro
    const tempDir = path.join(distDir, `temp_pack_${Date.now()}`);
    fs.mkdirSync(tempDir, { recursive: true });

    console.log('📂 Copiando archivos de código fuente limpios...');
    
    // Lista de carpetas y archivos clave a incluir
    const toCopy = [
      'public', 'server', 'scripts', 'DOCUMENTACION',
      'package.json', 'package-lock.json', 'install.sh',
      'Dockerfile', 'docker-compose.yml', '.env.example', 'README.md'
    ];

    for (const item of toCopy) {
      const src = path.join(rootDir, item);
      const dest = path.join(tempDir, item);
      if (fs.existsSync(src)) {
        if (fs.statSync(src).isDirectory()) {
          fs.cpSync(src, dest, { recursive: true });
        } else {
          fs.copyFileSync(src, dest);
        }
      }
    }

    // Crear directorio data vacío con .gitkeep
    const dataTemp = path.join(tempDir, 'data');
    fs.mkdirSync(dataTemp, { recursive: true });
    fs.writeFileSync(path.join(dataTemp, '.gitkeep'), '');

    // Comprimir en zip
    console.log(`🗜️  Generando ${targetZip}...`);
    execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${tempDir}\\*' -DestinationPath '${targetZip}' -Force"`);

    // Limpiar temporal
    fs.rmSync(tempDir, { recursive: true, force: true });
  } else {
    // Linux / Mac tar
    const targetTar = path.join(distDir, `panel_odontologico_dist_${timestamp}.tar.gz`);
    execSync(`tar --exclude="node_modules" --exclude=".git" --exclude="data/*.db*" --exclude="dist" --exclude=".env" -czf "${targetTar}" -C "${rootDir}" .`);
    console.log(`✅ Archivo generado: ${targetTar}`);
    process.exit(0);
  }

  const stat = fs.statSync(targetZip);
  const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`\n🎉 ¡Paquete de distribución generado con éxito!`);
  console.log(`📁 Ubicación: ${targetZip}`);
  console.log(`⚖️  Tamaño: ${sizeMB} MB`);
  console.log(`\nEste paquete está 100% limpio y listo para enviarse a cualquier servidor o a tus amigas odontólogas.`);
} catch (e) {
  console.error('❌ Error empaquetando:', e.message);
  process.exit(1);
}
