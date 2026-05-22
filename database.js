const mysql = require('mysql2');

// Crear pool de conexiones (mejor que createConnection)
const pool = mysql.createPool({
  host: 'localhost',
  user: 'root',
  password: 'Acceso01', // coloca tu contraseña si tienes
  database: 'control_combustible',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// Probar conexión
pool.getConnection((err, connection) => {
  if (err) {
    console.error('❌ Error conectando a MySQL:', err.message);
    return;
  }
  console.log('✅ Conectado correctamente a MySQL');
  connection.release();
});

module.exports = pool;