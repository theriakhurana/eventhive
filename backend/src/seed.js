import 'dotenv/config';
import mongoose from 'mongoose';
import User from './models/User.js';
import Event from './models/Event.js';
import Ticket from './models/Ticket.js';
import { connectDB } from './config/db.js';
import { connectRedis, cacheDel, cacheDelPrefix, disconnectRedis } from './config/redis.js';
import { slugify } from './utils/helpers.js';

const PASSWORD = 'Password@123';
const H = 3600 * 1000;
const D = 24 * H;
const at = (ms) => new Date(Date.now() + ms);

async function seed() {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set');
  await connectDB(process.env.MONGO_URI);
  await connectRedis(process.env.REDIS_URL);

  console.log('Clearing existing data...');
  await Promise.all([Ticket.deleteMany({}), Event.deleteMany({}), User.deleteMany({})]);
  await Promise.all([User.init(), Event.init(), Ticket.init()]); // make sure all indexes exist

  const passwordHash = await User.hashPassword(PASSWORD);
  const [admin, organizer, gatekeeper, aarav, diya] = await User.create([
    { name: 'Admin User', email: 'admin@eventhive.dev', rollNumber: 'ADMIN001', department: 'Administration', role: 'admin', passwordHash },
    { name: 'Riya Kapoor', email: 'organizer@eventhive.dev', rollNumber: '2210990101', department: 'CSE', role: 'organizer', passwordHash },
    { name: 'Karan Mehta', email: 'gatekeeper@eventhive.dev', rollNumber: '2310990202', department: 'ECE', role: 'gatekeeper', passwordHash },
    { name: 'Aarav Sharma', email: 'aarav@eventhive.dev', rollNumber: '2310990412', department: 'CSE', role: 'student', passwordHash },
    { name: 'Diya Verma', email: 'diya@eventhive.dev', rollNumber: '2310990527', department: 'IT', role: 'student', passwordHash },
  ]);

  const defs = [
    { title: 'HackHive 2026: 24-Hour Hackathon', category: 'Technical', venue: 'Innovation Lab, Block B', capacity: 150, start: 3 * D, len: 24 * H,
      description: 'Build, break and ship in 24 hours. Teams of up to four, mentors from industry, and prizes across web, AI and sustainability tracks. Bring a laptop and a charger.' },
    { title: 'Intro to Generative AI Workshop', category: 'Workshop', venue: 'Seminar Hall 2', capacity: 60, start: 2 * D, len: 3 * H,
      description: 'A hands-on session on prompting, retrieval and building a small AI assistant. No prior ML experience required.' },
    { title: 'Rang Tarang: Annual Cultural Night', category: 'Cultural', venue: 'Main Auditorium', capacity: 500, start: 7 * D, len: 4 * H,
      description: 'Dance, music, theatre and a battle of the bands. Doors open at 5:30 PM.' },
    { title: 'Live Today: Competitive Coding Sprint', category: 'Technical', venue: 'Computer Centre, Lab 4', capacity: 100, start: -0.5 * H, len: 3.5 * H,
      description: 'A running event so you can test check-in right now. Register, open your pass, and scan it at the gate.' },
    { title: 'Guest Lecture: Careers in Cybersecurity', category: 'Seminar', venue: 'Lecture Theatre 1', capacity: 2, start: 4 * D, len: 2 * H,
      description: 'Only 2 seats, which makes it handy for testing the Event Full flow. A practitioner talks about breaking into security roles.' },
    { title: 'Inter-Department Football Cup', category: 'Sports', venue: 'University Ground', capacity: 80, start: 10 * D, len: 6 * H,
      description: 'Knockout football across departments. Spectators are welcome; register to reserve a place in the stands.' },
  ];

  const events = await Event.create(
    defs.map((d) => ({
      title: d.title, slug: slugify(d.title), description: d.description, category: d.category, venue: d.venue,
      startTime: at(d.start), endTime: at(d.start + d.len), capacity: d.capacity,
      organizerId: organizer._id, assignedGatekeepers: [gatekeeper._id], status: 'published',
    }))
  );
  await Event.create({
    title: 'Draft: Alumni Meet 2027', slug: slugify('Draft Alumni Meet 2027'), category: 'Seminar', venue: 'TBD',
    description: 'Unpublished draft visible only on the organizer dashboard.', startTime: at(40 * D), endTime: at(40 * D + 5 * H),
    capacity: 200, organizerId: organizer._id, status: 'draft',
  });

  await cacheDel('events:published');
  await cacheDelPrefix('event:');
  await disconnectRedis();
  await mongoose.disconnect();

  console.log(`\nSeeded ${events.length + 1} events and 5 users. Password for every account: ${PASSWORD}\n`);
  console.log('  admin      admin@eventhive.dev');
  console.log('  organizer  organizer@eventhive.dev');
  console.log('  gatekeeper gatekeeper@eventhive.dev  (assigned to all published events)');
  console.log('  student    aarav@eventhive.dev');
  console.log('  student    diya@eventhive.dev\n');
  void admin; void aarav; void diya;
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
