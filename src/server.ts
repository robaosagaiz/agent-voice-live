import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { config } from './config';
import { logger } from './utils/logger';
import { healthRouter } from './routes/health';
import { conversationsRouter } from './routes/conversations';
import { setupLiveSocket } from './ws/liveSocket';

const app = express();

app.use(express.json());
app.use(healthRouter);
app.use(conversationsRouter);
app.use('/uploads', express.static(path.resolve(process.cwd(), 'data', 'uploads')));
app.use(express.static(path.resolve(process.cwd(), 'public')));

app.get('*splat', (_req, res) => {
  res.sendFile(path.resolve(process.cwd(), 'public/index.html'));
});

const server = http.createServer(app);
setupLiveSocket(server);

server.listen(config.PORT, config.HOST, () => {
  logger.info(
    { host: config.HOST, port: config.PORT, model: config.GEMINI_MODEL },
    'Agent Voice Live server on',
  );
  if (!config.GEMINI_API_KEY) {
    logger.warn('GEMINI_API_KEY ausente: a conexão live falhará até configurar o .env');
  }
});
