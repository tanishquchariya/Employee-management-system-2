import { Router } from 'express';
import * as controller from './performance.controller.js';
import * as schemas from './performance.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requirePermissions, requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const router = Router();

const canView = requireAnyPermission(
  PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_VIEW_OWN, PERMISSIONS.PERFORMANCE_MANAGE_DEPT
);
const canManageTeam = requireAnyPermission(PERMISSIONS.PERFORMANCE_MANAGE, PERMISSIONS.PERFORMANCE_MANAGE_DEPT);
const canManageAll = requirePermissions(PERMISSIONS.PERFORMANCE_MANAGE);

router.get('/analytics', requireAnyPermission(PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE_DEPT), controller.analytics);

router.get('/goals', canView, validate(schemas.listSchema), controller.listGoals);
router.post('/goals', canView, validate(schemas.goalSchema), controller.createGoal);
router.patch('/goals/:id', canView, validate(schemas.updateGoalSchema), controller.updateGoal);
router.delete('/goals/:id', canManageTeam, validate(schemas.idParamSchema), controller.deleteGoal);

router.get('/feedback', canView, validate(schemas.listSchema), controller.listFeedback);
router.post('/feedback', canView, validate(schemas.feedbackSchema), controller.createFeedback);
router.delete('/feedback/:id', canView, validate(schemas.idParamSchema), controller.deleteFeedback);

router.get('/promotions', requireAnyPermission(PERMISSIONS.PERFORMANCE_VIEW, PERMISSIONS.PERFORMANCE_MANAGE, PERMISSIONS.PERFORMANCE_MANAGE_DEPT), validate(schemas.listSchema), controller.listPromotions);
router.post('/promotions', canManageAll, validate(schemas.promotionSchema), controller.createPromotion);

router.get('/cycles', canView, controller.listCycles);
router.post('/cycles', canManageAll, validate(schemas.cycleSchema), controller.createCycle);
router.patch('/cycles/:id', canManageAll, validate(schemas.updateCycleSchema), controller.updateCycle);
router.delete('/cycles/:id', canManageAll, validate(schemas.idParamSchema), controller.deleteCycle);

router.get('/reviews', canView, validate(schemas.listSchema), controller.listReviews);
router.post('/reviews', canManageTeam, validate(schemas.reviewSchema), controller.createReview);
router.get('/reviews/:id', canView, validate(schemas.idParamSchema), controller.getReview);
router.put('/reviews/:id', canManageTeam, validate(schemas.updateReviewSchema), controller.updateReview);
router.patch('/reviews/:id', canManageTeam, validate(schemas.updateReviewSchema), controller.updateReview);
router.post('/reviews/:id/self-review', canView, validate(schemas.selfReviewSchema), controller.submitSelfReview);
router.delete('/reviews/:id', canManageAll, validate(schemas.idParamSchema), controller.deleteReview);

export default router;
