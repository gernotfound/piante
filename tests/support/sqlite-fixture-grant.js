// Explicit privileged fixture writes still obey the production SQL fence.
// The savepoint ensures even a deliberately rejected fixture leaves no grant.
export function fixtureWrite(db, write) {
  db.exec("SAVEPOINT fixture_write");
  try {
    db.prepare("INSERT INTO recovery_write_grant(id,expires_at) VALUES (1,?)")
      .run(Math.floor(Date.now()/1000)+60);
    const result = write();
    db.exec("DELETE FROM recovery_write_grant; RELEASE fixture_write");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO fixture_write; RELEASE fixture_write");
    throw error;
  }
}
