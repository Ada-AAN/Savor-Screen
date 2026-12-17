import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from './app.js';

const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(projectDirectory, 'public');
const port = Number.parseInt(process.env.PORT ?? '3000', 10);

app.use(express.static(publicDirectory));

app.get('*path', (req, res) => {
  res.sendFile(path.join(publicDirectory, 'index.html'));
});

app.listen(port, () => {
  console.log(`Savor & Screen is running at http://localhost:${port}`);
});
