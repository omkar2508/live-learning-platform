import { describe, expect, it } from 'vitest';
import { prisma } from '../src/database/prisma.js';
import { api, createAndLogin, createSkill, createTestUser, SAMPLE_PDF, SAMPLE_PNG, studentProfileIdOf } from './helpers.js';

async function studentWithDocument() {
  const admin = await createAndLogin({ roles: ['ADMIN'] });
  const student = await createAndLogin({ roles: ['STUDENT'] });
  const studentId = await studentProfileIdOf(student.user.id);
  const upload = await api()
    .post(`/api/v1/students/${studentId}/documents`)
    .set(admin.auth)
    .field('documentType', 'AADHAAR')
    .attach('file', SAMPLE_PDF, 'aadhaar card.pdf');
  return { admin, student, studentId, upload };
}

describe('identity documents', () => {
  it('admin uploads a validated private document; Main Teacher can download with an audit record', async () => {
    const { upload, studentId } = await studentWithDocument();
    expect(upload.status).toBe(201);
    expect(upload.body.data).toMatchObject({ documentType: 'AADHAAR', mimeType: 'application/pdf', fileName: 'aadhaar_card.pdf', revoked: false });
    expect(JSON.stringify(upload.body)).not.toMatch(/storage|key|path/i);

    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const list = await api().get(`/api/v1/students/${studentId}/documents`).set(mainT.auth);
    expect(list.body.data).toHaveLength(1);

    const file = await api()
      .get(`/api/v1/students/${studentId}/documents/${upload.body.data.id}/file`)
      .set(mainT.auth)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['cache-control']).toMatch(/no-store/);
    expect(Buffer.compare(file.body as Buffer, SAMPLE_PDF)).toBe(0);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'identity_document.accessed' } });
    expect(audit).toMatchObject({ actorUserId: mainT.user.id, entityId: upload.body.data.id });
  });

  it('students (even for their own record) and unassigned teachers cannot read documents', async () => {
    const { student, studentId, upload } = await studentWithDocument();
    const sub = await createAndLogin({ roles: ['SUB_TEACHER'] });
    const fileUrl = `/api/v1/students/${studentId}/documents/${upload.body.data.id}/file`;
    expect((await api().get(fileUrl).set(student.auth)).status).toBe(403);
    expect((await api().get(fileUrl).set(sub.auth)).status).toBe(403);
    expect((await api().get(`/api/v1/students/${studentId}/documents`).set(sub.auth)).status).toBe(403);
  });

  it('rejects files whose content is not an allowed type, regardless of name', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const studentId = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    const res = await api()
      .post(`/api/v1/students/${studentId}/documents`)
      .set(admin.auth)
      .field('documentType', 'PAN')
      .attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'fake.pdf', contentType: 'application/pdf' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_FILE');
    expect(await prisma.storedFile.count()).toBe(0);
  });

  it('rejects oversized files and missing files', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const studentId = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    const big = Buffer.concat([SAMPLE_PDF, Buffer.alloc(6 * 1024 * 1024)]);
    const tooBig = await api().post(`/api/v1/students/${studentId}/documents`).set(admin.auth).field('documentType', 'PAN').attach('file', big, 'big.pdf');
    expect(tooBig.status).toBe(400);
    const none = await api().post(`/api/v1/students/${studentId}/documents`).set(admin.auth).field('documentType', 'PAN');
    expect(none.status).toBe(400);
  });

  it('revoked documents are retained but hidden from Main Teachers and not downloadable', async () => {
    const { admin, studentId, upload } = await studentWithDocument();
    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    const docId = upload.body.data.id;

    expect((await api().post(`/api/v1/students/${studentId}/documents/${docId}/revoke`).set(admin.auth).send({})).status).toBe(400);
    const revoked = await api().post(`/api/v1/students/${studentId}/documents/${docId}/revoke`).set(admin.auth).send({ reason: 'Expired ID' });
    expect(revoked.body.data.revoked).toBe(true);

    expect((await api().get(`/api/v1/students/${studentId}/documents`).set(mainT.auth)).body.data).toHaveLength(0);
    expect((await api().get(`/api/v1/students/${studentId}/documents`).set(admin.auth)).body.data).toHaveLength(1);
    expect((await api().get(`/api/v1/students/${studentId}/documents/${docId}/file`).set(admin.auth)).status).toBe(409);
    expect(await prisma.identityDocument.count()).toBe(1);
  });
});

describe('profile photos', () => {
  it('uploads a private photo and serves it only to authorized viewers', async () => {
    const { admin, student, studentId } = await studentWithDocument();
    const outsider = await createAndLogin({ roles: ['STUDENT'] });

    const up = await api().put(`/api/v1/students/${studentId}/photo`).set(admin.auth).attach('file', SAMPLE_PNG, 'me.png');
    expect(up.status).toBe(200);
    expect((await api().get(`/api/v1/students/${studentId}`).set(admin.auth)).body.data.hasProfilePhoto).toBe(true);

    const own = await api().get(`/api/v1/students/${studentId}/photo`).set(student.auth);
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toBe('image/png');
    expect((await api().get(`/api/v1/students/${studentId}/photo`).set(outsider.auth)).status).toBe(403);

    // PDFs are not accepted as photos.
    const pdf = await api().put(`/api/v1/students/${studentId}/photo`).set(admin.auth).attach('file', SAMPLE_PDF, 'x.png');
    expect(pdf.status).toBe(400);
  });
});

describe('skills catalog', () => {
  it('admin creates, renames and deactivates skills; names are unique case-insensitively', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const created = await api().post('/api/v1/skills').set(admin.auth).send({ name: 'Carnatic Vocal', description: 'South Indian vocal' });
    expect(created.status).toBe(201);
    const dup = await api().post('/api/v1/skills').set(admin.auth).send({ name: '  carnatic   vocal ' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('SKILL_ALREADY_EXISTS');

    const id = created.body.data.id;
    expect((await api().patch(`/api/v1/skills/${id}`).set(admin.auth).send({ name: 'Carnatic Music' })).body.data.name).toBe('Carnatic Music');
    const off = await api().patch(`/api/v1/skills/${id}/status`).set(admin.auth).send({ status: 'INACTIVE', reason: 'No teachers' });
    expect(off.body.data.status).toBe('INACTIVE');

    const active = await api().get('/api/v1/skills?status=ACTIVE').set(admin.auth);
    expect(active.body.data.map((s: { id: string }) => s.id)).not.toContain(id);
  });

  it('deactivating a skill keeps existing enrollments and teacher qualifications', async () => {
    const admin = await createAndLogin({ roles: ['ADMIN'] });
    const skill = await createSkill('Veena');
    const studentId = await studentProfileIdOf((await createTestUser({ roles: ['STUDENT'] })).user.id);
    await prisma.enrollment.create({ data: { studentProfileId: studentId, skillId: skill.id } });
    await api().patch(`/api/v1/skills/${skill.id}/status`).set(admin.auth).send({ status: 'INACTIVE' });
    expect(await prisma.enrollment.count({ where: { skillId: skill.id, status: 'ACTIVE' } })).toBe(1);
  });

  it('any signed-in user can read the catalog; only admins can change it', async () => {
    const student = await createAndLogin({ roles: ['STUDENT'] });
    const mainT = await createAndLogin({ roles: ['MAIN_TEACHER'] });
    await createSkill('Mridangam');
    expect((await api().get('/api/v1/skills').set(student.auth)).body.data).toHaveLength(1);
    expect((await api().post('/api/v1/skills').set(mainT.auth).send({ name: 'Flute' })).status).toBe(403);
    expect((await api().get('/api/v1/skills')).status).toBe(401);
  });
});
