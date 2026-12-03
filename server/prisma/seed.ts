/**
 * Development seed. Creates the initial Admin from SEED_ADMIN_* environment variables
 * (no credentials live in source code) and, optionally, sample teacher/student accounts.
 * Safe to re-run: existing users are never overwritten.
 */
import { GuardianRelationship, PrismaClient } from '@prisma/client';
import { passwordSchema } from '../src/common/validation.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { normalizePhone } from '../src/utils/phone.js';

const prisma = new PrismaClient();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} must be set in .env to run the seed`);
  return value;
}

function validPassword(name: string): string {
  const result = passwordSchema.safeParse(required(name));
  if (!result.success) {
    throw new Error(`${name} does not meet the password policy: ${result.error.issues.map((i) => i.message).join('; ')}`);
  }
  return result.data;
}

function phone(raw: string): string {
  const normalized = normalizePhone(raw);
  if (!normalized) throw new Error(`Invalid phone number: ${raw}`);
  return normalized;
}

async function seedAdmin() {
  const adminPhone = phone(required('SEED_ADMIN_PHONE'));
  const existing = await prisma.user.findUnique({ where: { phone: adminPhone }, include: { adminProfile: true } });

  if (existing) {
    if (!existing.adminProfile) await prisma.adminProfile.create({ data: { userId: existing.id } });
    console.log(`✔ Admin already exists (${adminPhone}); password left unchanged.`);
    return;
  }

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase() || null;
  await prisma.user.create({
    data: {
      fullName: process.env.SEED_ADMIN_NAME?.trim() || 'Platform Admin',
      phone: adminPhone,
      email,
      emailVerifiedAt: email ? new Date() : null,
      passwordHash: await hashPassword(validPassword('SEED_ADMIN_PASSWORD')),
      adminProfile: { create: {} },
    },
  });
  console.log(`✔ Created admin ${adminPhone}`);
}

async function seedDemoData() {
  const passwordHash = await hashPassword(validPassword('SEED_DEMO_PASSWORD'));
  const minorDob = new Date(Date.UTC(new Date().getUTCFullYear() - 12, 5, 15));

  const demoUsers = [
    {
      fullName: 'Lakshmi Iyer (Main Teacher)',
      phone: phone('9000000001'),
      teacherProfile: { create: { isMainTeacher: true, qualification: 'Natya Visharad' } },
    },
    {
      fullName: 'Priya Raman (Sub-Teacher)',
      phone: phone('9000000002'),
      teacherProfile: { create: { isMainTeacher: false, qualification: 'Diploma in Bharatanatyam' } },
    },
    {
      fullName: 'Ananya Rao (Adult Student)',
      phone: phone('9000000003'),
      studentProfile: {
        create: {
          dateOfBirth: new Date(Date.UTC(1998, 2, 10)),
          emergencyContacts: { create: [{ name: 'Ravi Rao', relationship: 'Spouse', phone: phone('9000000013') }] },
        },
      },
    },
    {
      fullName: 'Meera Nair (Minor Student)',
      phone: phone('9000000004'),
      studentProfile: {
        create: {
          dateOfBirth: minorDob,
          guardians: {
            create: [
              {
                name: 'Suresh Nair',
                relationship: GuardianRelationship.FATHER,
                phone: phone('9000000014'),
                consentMetadata: { consentGiven: true, method: 'IN_PERSON', consentedAt: new Date().toISOString(), recordedBy: 'seed' },
              },
            ],
          },
          emergencyContacts: { create: [{ name: 'Kavya Nair', relationship: 'Aunt', phone: phone('9000000015') }] },
        },
      },
    },
  ];

  for (const data of demoUsers) {
    const exists = await prisma.user.findUnique({ where: { phone: data.phone }, select: { id: true } });
    if (exists) {
      console.log(`• Demo user ${data.phone} already exists`);
      continue;
    }
    await prisma.user.create({ data: { ...data, passwordHash } });
    console.log(`✔ Created demo user ${data.fullName} (${data.phone})`);
  }

  await seedDemoAcademics();
}

const INITIAL_SKILLS = [
  { name: 'Bharatanatyam', description: 'Indian classical dance form originating in Tamil Nadu.' },
  { name: 'Guitar', description: 'Acoustic and electric guitar.' },
  { name: 'Singing', description: 'Vocal training.' },
  { name: 'Dance', description: 'General and contemporary dance.' },
];

/** Initial skill catalog. Upserts by slug, so admin edits to descriptions are kept on re-runs. */
async function seedSkills() {
  for (const skill of INITIAL_SKILLS) {
    const slug = skill.name.toLowerCase().replace(/\s+/g, '-');
    const existing = await prisma.skill.findUnique({ where: { slug } });
    if (existing) continue;
    await prisma.skill.create({ data: { ...skill, slug } });
    console.log(`✔ Created skill ${skill.name}`);
  }
}

/** Demo qualifications, enrollments and one teacher assignment. Idempotent. */
async function seedDemoAcademics() {
  const admin = await prisma.user.findUniqueOrThrow({ where: { phone: phone(required('SEED_ADMIN_PHONE')) } });
  const skill = (slug: string) => prisma.skill.findUniqueOrThrow({ where: { slug } });
  const [bharatanatyam, singing] = await Promise.all([skill('bharatanatyam'), skill('singing')]);
  const teacher = (p: string) => prisma.teacherProfile.findFirstOrThrow({ where: { user: { phone: phone(p) } } });
  const student = (p: string) => prisma.studentProfile.findFirstOrThrow({ where: { user: { phone: phone(p) } } });
  const [main, sub] = await Promise.all([teacher('9000000001'), teacher('9000000002')]);
  const [adult, minor] = await Promise.all([student('9000000003'), student('9000000004')]);

  for (const [teacherProfileId, skillIds] of [
    [main.id, [bharatanatyam.id, singing.id]],
    [sub.id, [bharatanatyam.id]],
  ] as const) {
    for (const skillId of skillIds) {
      await prisma.teacherSkill.upsert({
        where: { teacherProfileId_skillId: { teacherProfileId, skillId } },
        update: {},
        create: { teacherProfileId, skillId },
      });
    }
  }

  const enroll = async (studentProfileId: string, skillId: string) =>
    prisma.enrollment.upsert({
      where: { studentProfileId_skillId: { studentProfileId, skillId } },
      update: {},
      create: {
        studentProfileId,
        skillId,
        statusChanges: { create: { toStatus: 'ACTIVE', reason: 'Demo seed', changedByUserId: admin.id } },
      },
    });
  await enroll(adult.id, bharatanatyam.id);
  await enroll(adult.id, singing.id);
  const minorEnrollment = await enroll(minor.id, bharatanatyam.id);

  const open = await prisma.teacherAssignment.findUnique({ where: { openEnrollmentId: minorEnrollment.id } });
  if (!open) {
    await prisma.teacherAssignment.create({
      data: {
        enrollmentId: minorEnrollment.id,
        teacherProfileId: sub.id,
        assignedByUserId: admin.id,
        reason: 'Demo seed',
        openEnrollmentId: minorEnrollment.id,
      },
    });
  }
  console.log('✔ Demo skills, enrollments and assignment ready');
}

const LEAD_SOURCES = ['Website', 'Instagram', 'Facebook', 'WhatsApp', 'Referral', 'Phone Call', 'Walk-in', 'Other'];

/** Configurable lead sources (Admin can add/rename/deactivate later). Never overwrites edits. */
async function seedLeadSources() {
  for (const [i, name] of LEAD_SOURCES.entries()) {
    const slug = name.toLowerCase().replace(/\s+/g, '-');
    if (await prisma.leadSource.findUnique({ where: { slug } })) continue;
    await prisma.leadSource.create({ data: { name, slug, sortOrder: (i + 1) * 10 } });
    console.log(`✔ Created lead source ${name}`);
  }
}

async function main() {
  await seedAdmin();
  await seedSkills();
  await seedLeadSources();
  if (process.env.SEED_DEMO_DATA === 'true') await seedDemoData();
}

main()
  .catch((err: unknown) => {
    console.error(`✖ Seed failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
