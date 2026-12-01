import { Router } from 'express';
import { listUsers, updateUserRole, platformStats } from '../controllers/adminController.js';
import { protect, authorizeRoles } from '../middlewares/authMiddleware.js';

const router = Router();
router.use(protect, authorizeRoles('admin'));
router.get('/users', listUsers);
router.patch('/users/:id/role', updateUserRole);
router.get('/stats', platformStats);
export default router;
