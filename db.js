const mysql = require('mysql2');

const db = mysql.createConnection({
  host: 'localhost',
  user: 'root',
  password: 'Acceso01',
  database: 'control_combustible'
});

module.exports = db;