import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuditService } from '../../audit/audit.service';
import type { RequestUser } from '../decorators/current-user.decorator';

// Attach with @UseInterceptors(AuditLogInterceptor) on mutating routes
// where you want a generic "endpoint was called successfully" audit
// entry. For anything with meaningful before/after state (role changes,
// permission changes), call AuditService.record() directly in the
// service instead so previousState/newState are populated.
@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(private readonly auditService: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest();
    const user: RequestUser | undefined = request.user;
    const action = `${context.getClass().name}.${context.getHandler().name}`;

    return next.handle().pipe(
      tap(() => {
        if (!user) return;
        void this.auditService.record({
          tenantId: user.tenantId,
          userId: user.userId,
          action,
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
          correlationId: request.headers['x-correlation-id'],
        });
      }),
    );
  }
}
