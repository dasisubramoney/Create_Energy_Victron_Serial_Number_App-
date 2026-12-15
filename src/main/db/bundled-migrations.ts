import { parseMigrationFiles } from './migrate'

const files = import.meta.glob<string>('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
})

export const bundledMigrations = parseMigrationFiles(files)
