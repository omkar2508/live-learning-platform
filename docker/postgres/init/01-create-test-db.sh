#!/bin/sh
# Creates the isolated database used by the automated test suite.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE DATABASE llp_test OWNER "$POSTGRES_USER";
EOSQL
