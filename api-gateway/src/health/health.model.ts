import { ApiProperty, ApiSchema } from '@nestjs/swagger'

@ApiSchema({ name: 'Liveness' })
export class Liveness {
  @ApiProperty({ enum: ['ok'] })
  status: 'ok'
}

@ApiSchema({ name: 'Readiness' })
export class Readiness {
  @ApiProperty({ enum: ['ok', 'error'] })
  status: 'ok' | 'error'

  @ApiProperty({
    description: 'The status of each microservice',
    type: 'object',
    additionalProperties: { type: 'string', enum: ['UNKNOWN', 'SERVING', 'NOT_SERVING', 'SERVICE_UNKNOWN', 'UNREACHABLE'] }
  })
  services: Record<string, string>
}
