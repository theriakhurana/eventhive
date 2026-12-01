import { Router } from 'express';
import {
  listEvents, getEventBySlug, myEvents, assignedEvents, createEvent, updateEvent,
  addGatekeeper, removeGatekeeper, getAttendees, exportAttendanceCsv,
} from '../controllers/eventController.js';
import { registerForEvent } from '../controllers/ticketController.js';
import { protect, authorizeRoles } from '../middlewares/authMiddleware.js';
import { upload } from '../middlewares/upload.js';

const router = Router();
const managers = authorizeRoles('organizer', 'admin');

router.get('/', listEvents);
// Static segments must be declared before "/:slug"
router.get('/mine', protect, managers, myEvents);
router.get('/assigned', protect, authorizeRoles('gatekeeper', 'organizer', 'admin'), assignedEvents);

router.post('/', protect, managers, upload.single('banner'), createEvent);
router.patch('/:id', protect, managers, upload.single('banner'), updateEvent);
router.post('/:id/gatekeepers', protect, managers, addGatekeeper);
router.delete('/:id/gatekeepers/:userId', protect, managers, removeGatekeeper);
router.get('/:id/attendees', protect, managers, getAttendees);
router.get('/:id/attendance.csv', protect, managers, exportAttendanceCsv);
router.post('/:id/register', protect, authorizeRoles('student', 'organizer', 'admin'), registerForEvent);

router.get('/:slug', getEventBySlug);
export default router;
