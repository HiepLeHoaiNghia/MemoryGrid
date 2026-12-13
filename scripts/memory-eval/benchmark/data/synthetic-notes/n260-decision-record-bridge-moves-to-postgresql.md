# Decision record: bridge moves to PostgreSQL

Decision: bridge stores its data in PostgreSQL now. The switch landed recently, after the platform team agreed during last week's sync that the previous embedded store could not keep up with concurrent writes. Priya from infrastructure pushed for the change and handled the migration. Going forward, any new feature touching bridge persistence should target PostgreSQL directly, and local development setups need the updated connection settings from the shared configuration repository.
