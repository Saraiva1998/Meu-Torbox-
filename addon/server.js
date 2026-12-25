'use strict';

// Rodar local: node server.js  (depois abrir http://localhost:7000/configure)
const http = require('http');
const { createHandler } = require('./lib/addon');

const port = Number(process.env.PORT) || 7000;
http.createServer(createHandler()).listen(port, () => {
  console.log('TorBox Library addon em http://localhost:' + port + '/configure');
});
