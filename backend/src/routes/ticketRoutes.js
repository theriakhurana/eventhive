import { Router } from 'express';
import { myPasses, cancelTicket, verifyTicket } from '../controllers/ticketController.js';
import { protect, authorizeRoles } from '../middlewares/authMiddleware.js';
import { verifyLimiter } from '../middlewares/security.js';

const router = Router();
router.get('/my-passes', protect, myPasses);
router.patch('/:id/cancel', protect, cancelTicket);
router.post('/verify', verifyLimiter, protect, authorizeRoles('gatekeeper', 'organizer', 'admin'), verifyTicket);
export default router;
