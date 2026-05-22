app.get('/test-db', (req, res) => {

  db.query('SELECT 1 + 1 AS resultado', (err, results) => {

    if (err) {
      console.error(err);
      return res.status(500).json({
        mensaje: 'Error conectando a la base de datos',
        error: err.message
      });
    }

    res.json({
      mensaje: '✅ Conexión exitosa a MySQL',
      resultado: results[0].resultado
    });

  });

});