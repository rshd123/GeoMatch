const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
require('dotenv').config();
const { testConnection } = require('./config/database');
const driversRouter = require('./routes/drivers');
const reliefRouter = require('./routes/relief');
const authRouter = require('./routes/auth');
const { authenticate } = require('./middleware/auth');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(helmet());
app.use(cors());
app.use(morgan('combined'));
app.use(express.json({ limit: '50kb' }));
app.use(express.urlencoded({ extended: true }));

// Login: "Authorization: Bearer <token>" sets req.user = { id, role }.
// (Replaces the old mock middleware that trusted x-user-id / x-user-role headers.)
app.use(authenticate);

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/health/db', async (req, res) => {
  const connected = await testConnection();
  if (connected) {
    res.status(200).json({ status: 'ok', database: 'connected' });
  } else {
    res.status(503).json({ status: 'error', database: 'disconnected' });
  }
});

// Accounts: sign up, log in, current user
app.use('/api/auth', authRouter);

// Driver routes (existing live-drivers map)
app.use('/api/drivers', driversRouter);

// Disaster relief routes
app.use('/api', reliefRouter);

app.use('/api', (req, res) => {
  res.status(404).json({ error: { status: 404, message: `No route for ${req.method} ${req.originalUrl}` } });
});

// One error format everywhere: { error: { status, message } }
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status
    : err.type === 'entity.parse.failed' ? 400
      : err.type === 'entity.too.large' ? 413 : 500;
  if (status >= 500) console.error(err.stack || err);
  const message = status >= 500 ? 'Internal Server Error' : err.message;
  res.status(status).json({ error: { status, message } });
});

const startServer = async () => {
  if (require.main !== module) return; // imported (e.g. by tests): don't listen
  const dbConnected = await testConnection();
  if (!dbConnected) {
    console.error('Failed to connect to database. Exiting...');
    process.exit(1);
  }
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    // rain mode left on with messages waiting (e.g. after a restart): carry on processing
    require('./services/rainMode').resume();
  });
};

startServer();

module.exports = app;