const mysql = require('mysql2');

// Pool de conexiones — permite hasta 10 queries simultáneas.
// Antes era createConnection (1 sola conexión), lo que hacía que los
// reportes bloquearan todas las demás operaciones del sistema.
const db = mysql.createPool({
  host:             'localhost',
  user:             'root',
  password:         'Acceso01',
  database:         'control_combustible',
  connectionLimit:  20,      // máximo de conexiones simultáneas
  waitForConnections: true,  // encola las peticiones si se agota el pool
  queueLimit:       0        // sin límite de cola (0 = ilimitado)
});

db.on('connection', () => {
  console.log('🔗 Nueva conexión DB abierta desde el pool');
});

module.exports = db;
