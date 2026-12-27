import 'dotenv/config';
import { DataSourceOptions } from 'typeorm';
import { ENTITIES } from './entities';

export const dbOptions: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'homecare',
  password: process.env.DB_PASSWORD ?? 'homecare',
  database: process.env.DB_NAME ?? 'homecare',
  entities: ENTITIES,
  synchronize: process.env.DB_SYNC === 'true',
  logging: false,
};
