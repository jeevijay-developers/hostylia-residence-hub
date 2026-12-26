export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      agreements: {
        Row: {
          allocation_id: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          document_id: string | null
          id: string
          property_id: string
          sent_at: string | null
          signature_evidence: NonNullable<Json>
          signature_method: string | null
          signed_at: string | null
          signed_by_user_id: string | null
          status: string
          student_id: string
          template_version: string
          tenant_id: string
          updated_at: string
          void_reason: string | null
          voided_at: string | null
        }
        ComputedFields: never
        Insert: {
          allocation_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          document_id?: string | null
          id?: string
          property_id: string
          sent_at?: string | null
          signature_evidence?: NonNullable<Json>
          signature_method?: string | null
          signed_at?: string | null
          signed_by_user_id?: string | null
          status?: string
          student_id: string
          template_version: string
          tenant_id: string
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
        }
        Update: {
          allocation_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          document_id?: string | null
          id?: string
          property_id?: string
          sent_at?: string | null
          signature_evidence?: NonNullable<Json>
          signature_method?: string | null
          signed_at?: string | null
          signed_by_user_id?: string | null
          status?: string
          student_id?: string
          template_version?: string
          tenant_id?: string
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agreements_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agreements_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agreements_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agreements_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_agreements_allocation"
            columns: ["allocation_id"]
            isOneToOne: false
            referencedRelation: "allocations"
            referencedColumns: ["id"]
          },
        ]
      }
      allocations: {
        Row: {
          activated_at: string | null
          actual_end_date: string | null
          agreement_id: string | null
          bed_id: string
          billing_cycle_day: number | null
          block_id: string | null
          client_request_id: string | null
          closed_at: string | null
          created_at: string
          created_by: string | null
          currency: string
          deleted_at: string | null
          deleted_by: string | null
          deposit_snapshot_paise: number
          expected_end_date: string | null
          fee_plan_id: string | null
          floor_id: string
          id: string
          lock_in_until: string | null
          notice_given_at: string | null
          notice_period_days: number
          notice_reason: string | null
          notice_remarks: string | null
          property_id: string
          rent_snapshot_paise: number
          requested_move_out_date: string | null
          room_id: string
          start_date: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          actual_end_date?: string | null
          agreement_id?: string | null
          bed_id: string
          billing_cycle_day?: number | null
          block_id?: string | null
          client_request_id?: string | null
          closed_at?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deposit_snapshot_paise?: number
          expected_end_date?: string | null
          fee_plan_id?: string | null
          floor_id: string
          id?: string
          lock_in_until?: string | null
          notice_given_at?: string | null
          notice_period_days?: number
          notice_reason?: string | null
          notice_remarks?: string | null
          property_id: string
          rent_snapshot_paise: number
          requested_move_out_date?: string | null
          room_id: string
          start_date: string
          status?: string
          student_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          activated_at?: string | null
          actual_end_date?: string | null
          agreement_id?: string | null
          bed_id?: string
          billing_cycle_day?: number | null
          block_id?: string | null
          client_request_id?: string | null
          closed_at?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deposit_snapshot_paise?: number
          expected_end_date?: string | null
          fee_plan_id?: string | null
          floor_id?: string
          id?: string
          lock_in_until?: string | null
          notice_given_at?: string | null
          notice_period_days?: number
          notice_reason?: string | null
          notice_remarks?: string | null
          property_id?: string
          rent_snapshot_paise?: number
          requested_move_out_date?: string | null
          room_id?: string
          start_date?: string
          status?: string
          student_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "allocations_agreement_id_fkey"
            columns: ["agreement_id"]
            isOneToOne: false
            referencedRelation: "agreements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocations_bed_id_fkey"
            columns: ["bed_id"]
            isOneToOne: false
            referencedRelation: "beds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocations_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocations_floor_id_fkey"
            columns: ["floor_id"]
            isOneToOne: false
            referencedRelation: "floors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocations_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocations_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocations_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "allocations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance: {
        Row: {
          attendance_date: string
          block_id: string | null
          id: string
          leave_request_id: string | null
          marked_at: string
          marked_by: string
          notes: string | null
          property_id: string
          session: string
          source: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attendance_date: string
          block_id?: string | null
          id?: string
          leave_request_id?: string | null
          marked_at?: string
          marked_by: string
          notes?: string | null
          property_id: string
          session?: string
          source?: string
          status: string
          student_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          attendance_date?: string
          block_id?: string | null
          id?: string
          leave_request_id?: string | null
          marked_at?: string
          marked_by?: string
          notes?: string | null
          property_id?: string
          session?: string
          source?: string
          status?: string
          student_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_leave_request_id_fkey"
            columns: ["leave_request_id"]
            isOneToOne: false
            referencedRelation: "leave_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_user_id: string | null
          after_data: Json | null
          before_data: Json | null
          created_at: string
          effective_user_id: string | null
          entity_id: string | null
          entity_type: string
          id: string
          ip_address: unknown
          metadata: NonNullable<Json>
          property_id: string | null
          request_id: string | null
          support_session_id: string | null
          tenant_id: string | null
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          effective_user_id?: string | null
          entity_id?: string | null
          entity_type: string
          id?: string
          ip_address?: unknown
          metadata?: NonNullable<Json>
          property_id?: string | null
          request_id?: string | null
          support_session_id?: string | null
          tenant_id?: string | null
          user_agent?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          effective_user_id?: string | null
          entity_id?: string | null
          entity_type?: string
          id?: string
          ip_address?: unknown
          metadata?: NonNullable<Json>
          property_id?: string | null
          request_id?: string | null
          support_session_id?: string | null
          tenant_id?: string | null
          user_agent?: string | null
        }
        Relationships: []
      }
      backend_capabilities: {
        Row: {
          contract_version: number
          deployed_at: string
          key: string
        }
        ComputedFields: never
        Insert: {
          contract_version?: number
          deployed_at?: string
          key: string
        }
        Update: {
          contract_version?: number
          deployed_at?: string
          key?: string
        }
        Relationships: []
      }
      background_jobs: {
        Row: {
          attempt_count: number
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string
          job_type: string
          last_error: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          payload: NonNullable<Json>
          priority: number
          property_id: string | null
          run_after: string
          status: string
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key: string
          job_type: string
          last_error?: string | null
          locked_at?: string | null
          locked_by?: string | null
          max_attempts?: number
          payload?: NonNullable<Json>
          priority?: number
          property_id?: string | null
          run_after?: string
          status?: string
          tenant_id?: string | null
        }
        Update: {
          attempt_count?: number
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key?: string
          job_type?: string
          last_error?: string | null
          locked_at?: string | null
          locked_by?: string | null
          max_attempts?: number
          payload?: NonNullable<Json>
          priority?: number
          property_id?: string | null
          run_after?: string
          status?: string
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "background_jobs_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "background_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      beds: {
        Row: {
          block_id: string | null
          code: string
          created_at: string
          currency: string
          deleted_at: string | null
          floor_id: string
          id: string
          maintenance_until: string | null
          notes: string | null
          property_id: string
          rent_override_paise: number | null
          room_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          block_id?: string | null
          code: string
          created_at?: string
          currency?: string
          deleted_at?: string | null
          floor_id: string
          id?: string
          maintenance_until?: string | null
          notes?: string | null
          property_id: string
          rent_override_paise?: number | null
          room_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          block_id?: string | null
          code?: string
          created_at?: string
          currency?: string
          deleted_at?: string | null
          floor_id?: string
          id?: string
          maintenance_until?: string | null
          notes?: string | null
          property_id?: string
          rent_override_paise?: number | null
          room_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "beds_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds_floor_id_fkey"
            columns: ["floor_id"]
            isOneToOne: false
            referencedRelation: "floors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      blocks: {
        Row: {
          code: string | null
          created_at: string
          deleted_at: string | null
          display_order: number
          gender_policy: string | null
          id: string
          name: string
          property_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code?: string | null
          created_at?: string
          deleted_at?: string | null
          display_order?: number
          gender_policy?: string | null
          id?: string
          name: string
          property_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          code?: string | null
          created_at?: string
          deleted_at?: string | null
          display_order?: number
          gender_policy?: string | null
          id?: string
          name?: string
          property_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blocks_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blocks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      complaint_categories: {
        Row: {
          created_at: string
          created_by: string | null
          default_priority: string
          deleted_at: string | null
          deleted_by: string | null
          description: string | null
          display_order: number
          id: string
          is_active: boolean
          name: string
          property_id: string
          sla_minutes: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          default_priority?: string
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name: string
          property_id: string
          sla_minutes: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          default_priority?: string
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string | null
          display_order?: number
          id?: string
          is_active?: boolean
          name?: string
          property_id?: string
          sla_minutes?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "complaint_categories_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_categories_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      complaint_comments: {
        Row: {
          author_role: string | null
          author_user_id: string
          body: string
          complaint_id: string
          created_at: string
          id: string
          property_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          author_role?: string | null
          author_user_id: string
          body: string
          complaint_id: string
          created_at?: string
          id?: string
          property_id: string
          tenant_id: string
        }
        Update: {
          author_role?: string | null
          author_user_id?: string
          body?: string
          complaint_id?: string
          created_at?: string
          id?: string
          property_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "complaint_comments_complaint_id_fkey"
            columns: ["complaint_id"]
            isOneToOne: false
            referencedRelation: "complaints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_complaint_id_fkey"
            columns: ["complaint_id"]
            isOneToOne: false
            referencedRelation: "v_complaints_feed"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      complaints: {
        Row: {
          assigned_at: string | null
          assigned_to: string | null
          bed_id: string | null
          block_id: string | null
          category_id: string
          closed_at: string | null
          complaint_number: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          description: string
          id: string
          is_anonymous: boolean
          priority: string
          property_id: string
          rating: number | null
          rating_comment: string | null
          reopen_until: string | null
          reopened_at: string | null
          resolution_summary: string | null
          resolved_at: string | null
          resolved_by: string | null
          room_id: string | null
          sla_breached_at: string | null
          sla_due_at: string
          status: string
          student_id: string
          tenant_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string | null
          assigned_to?: string | null
          bed_id?: string | null
          block_id?: string | null
          category_id: string
          closed_at?: string | null
          complaint_number: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          description: string
          id?: string
          is_anonymous?: boolean
          priority?: string
          property_id: string
          rating?: number | null
          rating_comment?: string | null
          reopen_until?: string | null
          reopened_at?: string | null
          resolution_summary?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          room_id?: string | null
          sla_breached_at?: string | null
          sla_due_at: string
          status?: string
          student_id: string
          tenant_id: string
          title: string
          updated_at?: string
        }
        Update: {
          assigned_at?: string | null
          assigned_to?: string | null
          bed_id?: string | null
          block_id?: string | null
          category_id?: string
          closed_at?: string | null
          complaint_number?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          description?: string
          id?: string
          is_anonymous?: boolean
          priority?: string
          property_id?: string
          rating?: number | null
          rating_comment?: string | null
          reopen_until?: string | null
          reopened_at?: string | null
          resolution_summary?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          room_id?: string | null
          sla_breached_at?: string | null
          sla_due_at?: string
          status?: string
          student_id?: string
          tenant_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "complaints_bed_id_fkey"
            columns: ["bed_id"]
            isOneToOne: false
            referencedRelation: "beds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "complaint_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_participants: {
        Row: {
          conversation_id: string
          id: string
          joined_at: string
          last_read_at: string | null
          left_at: string | null
          participant_role: Database["public"]["Enums"]["app_role"]
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          conversation_id: string
          id?: string
          joined_at?: string
          last_read_at?: string | null
          left_at?: string | null
          participant_role: Database["public"]["Enums"]["app_role"]
          tenant_id: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          id?: string
          joined_at?: string
          last_read_at?: string | null
          left_at?: string | null
          participant_role?: Database["public"]["Enums"]["app_role"]
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_participants_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_participants_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          conversation_type: string
          created_at: string
          created_by: string
          id: string
          property_id: string
          status: string
          student_id: string | null
          subject: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          conversation_type: string
          created_at?: string
          created_by: string
          id?: string
          property_id: string
          status?: string
          student_id?: string | null
          subject?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          conversation_type?: string
          created_at?: string
          created_by?: string
          id?: string
          property_id?: string
          status?: string
          student_id?: string | null
          subject?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversations_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      deposit_ledger_entries: {
        Row: {
          allocation_id: string
          amount_paise: number
          created_at: string
          created_by: string | null
          description: string
          direction: string
          entry_type: string
          id: string
          property_id: string
          reference_id: string | null
          reference_type: string | null
          student_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          allocation_id: string
          amount_paise: number
          created_at?: string
          created_by?: string | null
          description: string
          direction: string
          entry_type: string
          id?: string
          property_id: string
          reference_id?: string | null
          reference_type?: string | null
          student_id: string
          tenant_id: string
        }
        Update: {
          allocation_id?: string
          amount_paise?: number
          created_at?: string
          created_by?: string | null
          description?: string
          direction?: string
          entry_type?: string
          id?: string
          property_id?: string
          reference_id?: string | null
          reference_type?: string | null
          student_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "deposit_ledger_entries_allocation_id_fkey"
            columns: ["allocation_id"]
            isOneToOne: false
            referencedRelation: "allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_ledger_entries_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_ledger_entries_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_ledger_entries_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      device_push_tokens: {
        Row: {
          app_version: string | null
          created_at: string
          device_id: string | null
          expo_push_token: string
          failure_count: number
          id: string
          last_seen_at: string
          locale: string | null
          platform: string
          tenant_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string | null
          created_at?: string
          device_id?: string | null
          expo_push_token: string
          failure_count?: number
          id?: string
          last_seen_at?: string
          locale?: string | null
          platform: string
          tenant_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          app_version?: string | null
          created_at?: string
          device_id?: string | null
          expo_push_token?: string
          failure_count?: number
          id?: string
          last_seen_at?: string
          locale?: string | null
          platform?: string
          tenant_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_push_tokens_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      document_reviews: {
        Row: {
          action: string
          decided_at: string
          document_id: string
          id: string
          rejection_reason: string | null
          reviewer_id: string
          reviewer_role: string
        }
        ComputedFields: never
        Insert: {
          action: string
          decided_at?: string
          document_id: string
          id?: string
          rejection_reason?: string | null
          reviewer_id: string
          reviewer_role: string
        }
        Update: {
          action?: string
          decided_at?: string
          document_id?: string
          id?: string
          rejection_reason?: string | null
          reviewer_id?: string
          reviewer_role?: string
        }
        Relationships: [
          {
            foreignKeyName: "document_reviews_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          checksum: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          document_type: string
          id: string
          mime_type: string
          original_filename: string
          owner_id: string
          owner_type: string
          property_id: string | null
          rejection_reason: string | null
          size_bytes: number | null
          status: string
          storage_bucket: string
          storage_path: string
          tenant_id: string
          verification_status: string
          verified_at: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          checksum?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          document_type: string
          id?: string
          mime_type: string
          original_filename: string
          owner_id: string
          owner_type: string
          property_id?: string | null
          rejection_reason?: string | null
          size_bytes?: number | null
          status?: string
          storage_bucket: string
          storage_path: string
          tenant_id: string
          verification_status?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          checksum?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          document_type?: string
          id?: string
          mime_type?: string
          original_filename?: string
          owner_id?: string
          owner_type?: string
          property_id?: string | null
          rejection_reason?: string | null
          size_bytes?: number | null
          status?: string
          storage_bucket?: string
          storage_path?: string
          tenant_id?: string
          verification_status?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      fee_plan_components: {
        Row: {
          allow_zero_amount: boolean
          amount_paise: number
          component_type: string
          created_at: string
          display_order: number
          fee_plan_id: string
          id: string
          is_active: boolean
          is_refundable: boolean
          is_taxable: boolean
          name: string
          property_id: string
          tax_rate_basis_points: number
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allow_zero_amount?: boolean
          amount_paise: number
          component_type: string
          created_at?: string
          display_order?: number
          fee_plan_id: string
          id?: string
          is_active?: boolean
          is_refundable?: boolean
          is_taxable?: boolean
          name: string
          property_id: string
          tax_rate_basis_points?: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          allow_zero_amount?: boolean
          amount_paise?: number
          component_type?: string
          created_at?: string
          display_order?: number
          fee_plan_id?: string
          id?: string
          is_active?: boolean
          is_refundable?: boolean
          is_taxable?: boolean
          name?: string
          property_id?: string
          tax_rate_basis_points?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fee_plan_components_fee_plan_id_fkey"
            columns: ["fee_plan_id"]
            isOneToOne: false
            referencedRelation: "fee_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fee_plan_components_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fee_plan_components_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      fee_plans: {
        Row: {
          billing_frequency: string
          code: string
          created_at: string
          created_by: string | null
          currency: string
          deleted_at: string | null
          deleted_by: string | null
          due_day: number
          effective_from: string
          effective_until: string | null
          grace_period_days: number
          id: string
          late_fee_type: string
          late_fee_value: number
          name: string
          property_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          billing_frequency: string
          code: string
          created_at?: string
          created_by?: string | null
          currency?: string
          deleted_at?: string | null
          deleted_by?: string | null
          due_day: number
          effective_from: string
          effective_until?: string | null
          grace_period_days?: number
          id?: string
          late_fee_type?: string
          late_fee_value?: number
          name: string
          property_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          billing_frequency?: string
          code?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          deleted_at?: string | null
          deleted_by?: string | null
          due_day?: number
          effective_from?: string
          effective_until?: string | null
          grace_period_days?: number
          id?: string
          late_fee_type?: string
          late_fee_value?: number
          name?: string
          property_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "fee_plans_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fee_plans_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_responses: {
        Row: {
          answers: NonNullable<Json>
          id: string
          property_id: string
          respondent_user_id: string
          student_id: string | null
          submitted_at: string
          survey_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          answers: NonNullable<Json>
          id?: string
          property_id: string
          respondent_user_id: string
          student_id?: string | null
          submitted_at?: string
          survey_id: string
          tenant_id: string
        }
        Update: {
          answers?: NonNullable<Json>
          id?: string
          property_id?: string
          respondent_user_id?: string
          student_id?: string | null
          submitted_at?: string
          survey_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_responses_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_responses_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_responses_survey_id_fkey"
            columns: ["survey_id"]
            isOneToOne: false
            referencedRelation: "feedback_surveys"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_responses_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_surveys: {
        Row: {
          category: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          ends_at: string | null
          id: string
          property_id: string
          questions: NonNullable<Json>
          starts_at: string | null
          status: string
          tenant_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          ends_at?: string | null
          id?: string
          property_id: string
          questions: NonNullable<Json>
          starts_at?: string | null
          status?: string
          tenant_id: string
          title: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          ends_at?: string | null
          id?: string
          property_id?: string
          questions?: NonNullable<Json>
          starts_at?: string | null
          status?: string
          tenant_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_surveys_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_surveys_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      floors: {
        Row: {
          block_id: string | null
          created_at: string
          deleted_at: string | null
          display_order: number
          floor_number: number | null
          id: string
          layout_metadata: NonNullable<Json>
          name: string
          property_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          block_id?: string | null
          created_at?: string
          deleted_at?: string | null
          display_order?: number
          floor_number?: number | null
          id?: string
          layout_metadata?: NonNullable<Json>
          name: string
          property_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          block_id?: string | null
          created_at?: string
          deleted_at?: string | null
          display_order?: number
          floor_number?: number | null
          id?: string
          layout_metadata?: NonNullable<Json>
          name?: string
          property_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "floors_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "floors_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "floors_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      gate_events: {
        Row: {
          block_id: string | null
          created_at: string
          device_id: string | null
          direction: string
          event_at: string
          gate_pass_id: string | null
          id: string
          idempotency_key: string
          is_late: boolean
          method: string
          notes: string | null
          property_id: string
          recorded_by: string
          student_id: string | null
          tenant_id: string
          visitor_id: string | null
        }
        ComputedFields: never
        Insert: {
          block_id?: string | null
          created_at?: string
          device_id?: string | null
          direction: string
          event_at?: string
          gate_pass_id?: string | null
          id?: string
          idempotency_key: string
          is_late?: boolean
          method?: string
          notes?: string | null
          property_id: string
          recorded_by: string
          student_id?: string | null
          tenant_id: string
          visitor_id?: string | null
        }
        Update: {
          block_id?: string | null
          created_at?: string
          device_id?: string | null
          direction?: string
          event_at?: string
          gate_pass_id?: string | null
          id?: string
          idempotency_key?: string
          is_late?: boolean
          method?: string
          notes?: string | null
          property_id?: string
          recorded_by?: string
          student_id?: string | null
          tenant_id?: string
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gate_events_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_events_gate_pass_id_fkey"
            columns: ["gate_pass_id"]
            isOneToOne: false
            referencedRelation: "gate_passes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_events_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_events_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_events_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      gate_pass_approvals: {
        Row: {
          approver_type: string
          approver_user_id: string
          created_at: string
          decision: string
          gate_pass_id: string
          id: string
          property_id: string
          reason: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          approver_type: string
          approver_user_id: string
          created_at?: string
          decision: string
          gate_pass_id: string
          id?: string
          property_id: string
          reason?: string | null
          tenant_id: string
        }
        Update: {
          approver_type?: string
          approver_user_id?: string
          created_at?: string
          decision?: string
          gate_pass_id?: string
          id?: string
          property_id?: string
          reason?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gate_pass_approvals_gate_pass_id_fkey"
            columns: ["gate_pass_id"]
            isOneToOne: false
            referencedRelation: "gate_passes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_pass_approvals_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_pass_approvals_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      gate_pass_escalations: {
        Row: {
          escalated_at: string
          gate_pass_id: string
          property_id: string
          recipient_count: number
          resolved_at: string | null
          resolved_status: string | null
          tenant_id: string
          threshold_minutes: number
          waited_minutes: number
        }
        ComputedFields: never
        Insert: {
          escalated_at?: string
          gate_pass_id: string
          property_id: string
          recipient_count?: number
          resolved_at?: string | null
          resolved_status?: string | null
          tenant_id: string
          threshold_minutes: number
          waited_minutes: number
        }
        Update: {
          escalated_at?: string
          gate_pass_id?: string
          property_id?: string
          recipient_count?: number
          resolved_at?: string | null
          resolved_status?: string | null
          tenant_id?: string
          threshold_minutes?: number
          waited_minutes?: number
        }
        Relationships: [
          {
            foreignKeyName: "gate_pass_escalations_gate_pass_id_fkey"
            columns: ["gate_pass_id"]
            isOneToOne: true
            referencedRelation: "gate_passes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_pass_escalations_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_pass_escalations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      gate_passes: {
        Row: {
          actual_in_at: string | null
          actual_out_at: string | null
          block_id: string | null
          created_at: string
          created_by: string | null
          decision_reason: string | null
          deleted_at: string | null
          destination: string | null
          expected_in_at: string
          id: string
          manual_code_hash: string | null
          out_at: string
          parent_approved_at: string | null
          parent_approved_by: string | null
          pass_number: string
          property_id: string
          qr_expires_at: string | null
          qr_token_hash: string | null
          reason: string
          requires_parent_approval: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          warden_approved_at: string | null
          warden_approved_by: string | null
        }
        ComputedFields: never
        Insert: {
          actual_in_at?: string | null
          actual_out_at?: string | null
          block_id?: string | null
          created_at?: string
          created_by?: string | null
          decision_reason?: string | null
          deleted_at?: string | null
          destination?: string | null
          expected_in_at: string
          id?: string
          manual_code_hash?: string | null
          out_at: string
          parent_approved_at?: string | null
          parent_approved_by?: string | null
          pass_number: string
          property_id: string
          qr_expires_at?: string | null
          qr_token_hash?: string | null
          reason: string
          requires_parent_approval?: boolean
          status?: string
          student_id: string
          tenant_id: string
          updated_at?: string
          warden_approved_at?: string | null
          warden_approved_by?: string | null
        }
        Update: {
          actual_in_at?: string | null
          actual_out_at?: string | null
          block_id?: string | null
          created_at?: string
          created_by?: string | null
          decision_reason?: string | null
          deleted_at?: string | null
          destination?: string | null
          expected_in_at?: string
          id?: string
          manual_code_hash?: string | null
          out_at?: string
          parent_approved_at?: string | null
          parent_approved_by?: string | null
          pass_number?: string
          property_id?: string
          qr_expires_at?: string | null
          qr_token_hash?: string | null
          reason?: string
          requires_parent_approval?: boolean
          status?: string
          student_id?: string
          tenant_id?: string
          updated_at?: string
          warden_approved_at?: string | null
          warden_approved_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gate_passes_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_passes_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_passes_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_passes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      guardian_link_reviews: {
        Row: {
          attempts: number
          claimant_phone: string
          claimant_user_id: string
          created_at: string
          guardian_id: string
          id: string
          last_seen_at: string
          linked_profile_id: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          claimant_phone: string
          claimant_user_id: string
          created_at?: string
          guardian_id: string
          id?: string
          last_seen_at?: string
          linked_profile_id: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          tenant_id: string
        }
        Update: {
          attempts?: number
          claimant_phone?: string
          claimant_user_id?: string
          created_at?: string
          guardian_id?: string
          id?: string
          last_seen_at?: string
          linked_profile_id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guardian_link_reviews_guardian_id_fkey"
            columns: ["guardian_id"]
            isOneToOne: false
            referencedRelation: "guardians"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guardian_link_reviews_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      guardians: {
        Row: {
          address: Json | null
          created_at: string
          deleted_at: string | null
          email: string | null
          full_name: string
          id: string
          occupation: string | null
          phone: string
          portal_access_enabled: boolean
          profile_id: string | null
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: Json | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          full_name: string
          id?: string
          occupation?: string | null
          phone: string
          portal_access_enabled?: boolean
          profile_id?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          address?: Json | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          full_name?: string
          id?: string
          occupation?: string | null
          phone?: string
          portal_access_enabled?: boolean
          profile_id?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guardians_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guardians_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          allocation_id: string | null
          balance_paise: number
          billing_period_end: string | null
          billing_period_start: string | null
          buyer_gstin_snapshot: string | null
          client_request_id: string | null
          created_at: string
          created_by: string | null
          currency: string
          deleted_at: string | null
          deleted_by: string | null
          deposit_adjusted_paise: number
          discount_paise: number
          due_date: string
          fee_plan_id: string | null
          gst_invoice: boolean
          id: string
          invoice_number: string
          issue_date: string
          issued_at: string | null
          late_fee_paise: number
          notes: string | null
          paid_paise: number
          property_id: string
          refunded_paise: number
          seller_gstin_snapshot: string | null
          status: string
          student_id: string
          subtotal_paise: number
          tax_paise: number
          tenant_id: string
          total_paise: number
          updated_at: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        ComputedFields: never
        Insert: {
          allocation_id?: string | null
          balance_paise: number
          billing_period_end?: string | null
          billing_period_start?: string | null
          buyer_gstin_snapshot?: string | null
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deposit_adjusted_paise?: number
          discount_paise?: number
          due_date: string
          fee_plan_id?: string | null
          gst_invoice?: boolean
          id?: string
          invoice_number: string
          issue_date: string
          issued_at?: string | null
          late_fee_paise?: number
          notes?: string | null
          paid_paise?: number
          property_id: string
          refunded_paise?: number
          seller_gstin_snapshot?: string | null
          status?: string
          student_id: string
          subtotal_paise: number
          tax_paise?: number
          tenant_id: string
          total_paise: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          allocation_id?: string | null
          balance_paise?: number
          billing_period_end?: string | null
          billing_period_start?: string | null
          buyer_gstin_snapshot?: string | null
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          deleted_at?: string | null
          deleted_by?: string | null
          deposit_adjusted_paise?: number
          discount_paise?: number
          due_date?: string
          fee_plan_id?: string | null
          gst_invoice?: boolean
          id?: string
          invoice_number?: string
          issue_date?: string
          issued_at?: string | null
          late_fee_paise?: number
          notes?: string | null
          paid_paise?: number
          property_id?: string
          refunded_paise?: number
          seller_gstin_snapshot?: string | null
          status?: string
          student_id?: string
          subtotal_paise?: number
          tax_paise?: number
          tenant_id?: string
          total_paise?: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_allocation_id_fkey"
            columns: ["allocation_id"]
            isOneToOne: false
            referencedRelation: "allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_fee_plan_id_fkey"
            columns: ["fee_plan_id"]
            isOneToOne: false
            referencedRelation: "fee_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      leave_requests: {
        Row: {
          allocation_id: string
          block_id: string | null
          created_at: string
          end_date: string
          id: string
          property_id: string
          reason: string
          rejection_reason: string | null
          remarks: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          start_date: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allocation_id: string
          block_id?: string | null
          created_at?: string
          end_date: string
          id?: string
          property_id: string
          reason: string
          rejection_reason?: string | null
          remarks?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          start_date: string
          status?: string
          student_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          allocation_id?: string
          block_id?: string | null
          created_at?: string
          end_date?: string
          id?: string
          property_id?: string
          reason?: string
          rejection_reason?: string | null
          remarks?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          start_date?: string
          status?: string
          student_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_allocation_id_fkey"
            columns: ["allocation_id"]
            isOneToOne: false
            referencedRelation: "allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leave_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mess_feedback: {
        Row: {
          comment: string | null
          created_at: string
          id: string
          mess_menu_id: string
          property_id: string
          rating: number
          student_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          comment?: string | null
          created_at?: string
          id?: string
          mess_menu_id: string
          property_id: string
          rating: number
          student_id: string
          tenant_id: string
        }
        Update: {
          comment?: string | null
          created_at?: string
          id?: string
          mess_menu_id?: string
          property_id?: string
          rating?: number
          student_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mess_feedback_mess_menu_id_fkey"
            columns: ["mess_menu_id"]
            isOneToOne: false
            referencedRelation: "mess_menus"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_feedback_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_feedback_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_feedback_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mess_headcounts: {
        Row: {
          actual_count: number | null
          created_at: string
          expected_count: number
          id: string
          mess_menu_id: string
          property_id: string
          recorded_at: string | null
          recorded_by: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actual_count?: number | null
          created_at?: string
          expected_count?: number
          id?: string
          mess_menu_id: string
          property_id: string
          recorded_at?: string | null
          recorded_by?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          actual_count?: number | null
          created_at?: string
          expected_count?: number
          id?: string
          mess_menu_id?: string
          property_id?: string
          recorded_at?: string | null
          recorded_by?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mess_headcounts_mess_menu_id_fkey"
            columns: ["mess_menu_id"]
            isOneToOne: false
            referencedRelation: "mess_menus"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_headcounts_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_headcounts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mess_menu_items: {
        Row: {
          allergen_notes: string | null
          created_at: string
          description: string | null
          display_order: number
          id: string
          is_vegetarian: boolean | null
          item_name: string
          mess_menu_id: string
          property_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          allergen_notes?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_vegetarian?: boolean | null
          item_name: string
          mess_menu_id: string
          property_id: string
          tenant_id: string
        }
        Update: {
          allergen_notes?: string | null
          created_at?: string
          description?: string | null
          display_order?: number
          id?: string
          is_vegetarian?: boolean | null
          item_name?: string
          mess_menu_id?: string
          property_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mess_menu_items_mess_menu_id_fkey"
            columns: ["mess_menu_id"]
            isOneToOne: false
            referencedRelation: "mess_menus"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_menu_items_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_menu_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mess_menus: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          meal: string
          menu_date: string
          notes: string | null
          property_id: string
          published_at: string | null
          published_by: string | null
          serve_time: string | null
          status: string
          tenant_id: string
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          meal: string
          menu_date: string
          notes?: string | null
          property_id: string
          published_at?: string | null
          published_by?: string | null
          serve_time?: string | null
          status?: string
          tenant_id: string
          title?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          meal?: string
          menu_date?: string
          notes?: string | null
          property_id?: string
          published_at?: string | null
          published_by?: string | null
          serve_time?: string | null
          status?: string
          tenant_id?: string
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mess_menus_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mess_menus_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string | null
          conversation_id: string
          deleted_at: string | null
          document_id: string | null
          edited_at: string | null
          id: string
          message_type: string
          property_id: string
          sender_user_id: string
          sent_at: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          conversation_id: string
          deleted_at?: string | null
          document_id?: string | null
          edited_at?: string | null
          id?: string
          message_type?: string
          property_id: string
          sender_user_id: string
          sent_at?: string
          tenant_id: string
        }
        Update: {
          body?: string | null
          conversation_id?: string
          deleted_at?: string | null
          document_id?: string | null
          edited_at?: string | null
          id?: string
          message_type?: string
          property_id?: string
          sender_user_id?: string
          sent_at?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notice_recipients: {
        Row: {
          created_at: string
          notice_id: string
          property_id: string
          student_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          notice_id: string
          property_id: string
          student_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          notice_id?: string
          property_id?: string
          student_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notice_recipients_notice_id_fkey"
            columns: ["notice_id"]
            isOneToOne: false
            referencedRelation: "notices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notice_recipients_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notice_recipients_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notice_recipients_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notices: {
        Row: {
          audience_type: string
          body: string
          category: string
          channels: string[]
          client_request_id: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          expires_at: string | null
          id: string
          priority: string
          property_id: string
          publish_at: string | null
          published_at: string | null
          published_by: string | null
          status: string
          tenant_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          audience_type?: string
          body: string
          category?: string
          channels?: string[]
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          expires_at?: string | null
          id?: string
          priority?: string
          property_id: string
          publish_at?: string | null
          published_at?: string | null
          published_by?: string | null
          status?: string
          tenant_id: string
          title: string
          updated_at?: string
        }
        Update: {
          audience_type?: string
          body?: string
          category?: string
          channels?: string[]
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          expires_at?: string | null
          id?: string
          priority?: string
          property_id?: string
          publish_at?: string | null
          published_at?: string | null
          published_by?: string | null
          status?: string
          tenant_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notices_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_attempts: {
        Row: {
          attempt_number: number
          attempted_at: string
          completed_at: string | null
          error_code: string | null
          error_message: string | null
          id: string
          notification_id: string
          provider: string
          provider_message_ref: string | null
          response_code: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          attempt_number: number
          attempted_at?: string
          completed_at?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          notification_id: string
          provider: string
          provider_message_ref?: string | null
          response_code?: string | null
          status: string
        }
        Update: {
          attempt_number?: number
          attempted_at?: string
          completed_at?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          notification_id?: string
          provider?: string
          provider_message_ref?: string | null
          response_code?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_attempts_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          created_at: string
          gate_pass_requests_all: boolean
          id: string
          late_returns_all: boolean
          push_muted_categories: string[]
          tenant_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          gate_pass_requests_all?: boolean
          id?: string
          late_returns_all?: boolean
          push_muted_categories?: string[]
          tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          gate_pass_requests_all?: boolean
          id?: string
          late_returns_all?: boolean
          push_muted_categories?: string[]
          tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          channel: string
          created_at: string
          delivered_at: string | null
          event_type: string
          id: string
          idempotency_key: string
          locale: string
          payload: NonNullable<Json>
          property_id: string | null
          read_at: string | null
          recipient_email: string | null
          recipient_phone: string | null
          recipient_user_id: string | null
          scheduled_for: string
          sent_at: string | null
          status: string
          template_key: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          created_at?: string
          delivered_at?: string | null
          event_type: string
          id?: string
          idempotency_key: string
          locale?: string
          payload?: NonNullable<Json>
          property_id?: string | null
          read_at?: string | null
          recipient_email?: string | null
          recipient_phone?: string | null
          recipient_user_id?: string | null
          scheduled_for?: string
          sent_at?: string | null
          status?: string
          template_key: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          channel?: string
          created_at?: string
          delivered_at?: string | null
          event_type?: string
          id?: string
          idempotency_key?: string
          locale?: string
          payload?: NonNullable<Json>
          property_id?: string | null
          read_at?: string | null
          recipient_email?: string | null
          recipient_phone?: string | null
          recipient_user_id?: string | null
          scheduled_for?: string
          sent_at?: string | null
          status?: string
          template_key?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          billing_email: string | null
          billing_phone: string | null
          created_at: string
          deleted_at: string | null
          gstin: string | null
          id: string
          legal_name: string | null
          name: string
          pan_last4: string | null
          registered_address: Json | null
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          billing_email?: string | null
          billing_phone?: string | null
          created_at?: string
          deleted_at?: string | null
          gstin?: string | null
          id?: string
          legal_name?: string | null
          name: string
          pan_last4?: string | null
          registered_address?: Json | null
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          billing_email?: string | null
          billing_phone?: string | null
          created_at?: string
          deleted_at?: string | null
          gstin?: string | null
          id?: string
          legal_name?: string | null
          name?: string
          pan_last4?: string | null
          registered_address?: Json | null
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "organizations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_orders: {
        Row: {
          amount_paise: number
          created_at: string
          created_by_user_id: string
          currency: string
          expires_at: string | null
          gateway_checked_at: string | null
          gateway_status: string | null
          id: string
          idempotency_key: string
          invoice_id: string | null
          next_gateway_check_at: string | null
          property_id: string
          provider: string
          provider_order_ref: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_paise: number
          created_at?: string
          created_by_user_id: string
          currency?: string
          expires_at?: string | null
          gateway_checked_at?: string | null
          gateway_status?: string | null
          id?: string
          idempotency_key: string
          invoice_id?: string | null
          next_gateway_check_at?: string | null
          property_id: string
          provider: string
          provider_order_ref: string
          status?: string
          student_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount_paise?: number
          created_at?: string
          created_by_user_id?: string
          currency?: string
          expires_at?: string | null
          gateway_checked_at?: string | null
          gateway_status?: string | null
          id?: string
          idempotency_key?: string
          invoice_id?: string | null
          next_gateway_check_at?: string | null
          property_id?: string
          provider?: string
          provider_order_ref?: string
          status?: string
          student_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_orders_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_orders_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_invoice_aging"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_orders_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_orders_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_orders_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount_paise: number
          cheque_date: string | null
          client_request_id: string | null
          created_at: string
          currency: string
          id: string
          invoice_id: string | null
          metadata: NonNullable<Json>
          mode: string
          notes: string | null
          offline_reference: string | null
          paid_at: string | null
          payment_number: string
          payment_order_id: string | null
          property_id: string
          provider: string | null
          provider_order_ref: string | null
          provider_payment_ref: string | null
          recorded_by: string | null
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_paise: number
          cheque_date?: string | null
          client_request_id?: string | null
          created_at?: string
          currency?: string
          id?: string
          invoice_id?: string | null
          metadata?: NonNullable<Json>
          mode: string
          notes?: string | null
          offline_reference?: string | null
          paid_at?: string | null
          payment_number: string
          payment_order_id?: string | null
          property_id: string
          provider?: string | null
          provider_order_ref?: string | null
          provider_payment_ref?: string | null
          recorded_by?: string | null
          status?: string
          student_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount_paise?: number
          cheque_date?: string | null
          client_request_id?: string | null
          created_at?: string
          currency?: string
          id?: string
          invoice_id?: string | null
          metadata?: NonNullable<Json>
          mode?: string
          notes?: string | null
          offline_reference?: string | null
          paid_at?: string | null
          payment_number?: string
          payment_order_id?: string | null
          property_id?: string
          provider?: string | null
          provider_order_ref?: string | null
          provider_payment_ref?: string | null
          recorded_by?: string | null
          status?: string
          student_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "v_invoice_aging"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_payment_order_id_fkey"
            columns: ["payment_order_id"]
            isOneToOne: false
            referencedRelation: "payment_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_features: {
        Row: {
          configuration: NonNullable<Json>
          created_at: string
          enabled: boolean
          feature_key: string
          id: string
          limit_value: number | null
          plan_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          configuration?: NonNullable<Json>
          created_at?: string
          enabled?: boolean
          feature_key: string
          id?: string
          limit_value?: number | null
          plan_id: string
          updated_at?: string
        }
        Update: {
          configuration?: NonNullable<Json>
          created_at?: string
          enabled?: boolean
          feature_key?: string
          id?: string
          limit_value?: number | null
          plan_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_features_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      plans: {
        Row: {
          billing_interval: string
          code: string
          created_at: string
          currency: string
          description: string | null
          id: string
          is_active: boolean
          max_properties: number | null
          max_staff_seats: number | null
          name: string
          price_paise: number
          trial_days: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          billing_interval?: string
          code: string
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          is_active?: boolean
          max_properties?: number | null
          max_staff_seats?: number | null
          name: string
          price_paise?: number
          trial_days?: number
          updated_at?: string
        }
        Update: {
          billing_interval?: string
          code?: string
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          is_active?: boolean
          max_properties?: number | null
          max_staff_seats?: number | null
          name?: string
          price_paise?: number
          trial_days?: number
          updated_at?: string
        }
        Relationships: []
      }
      platform_role_assignments: {
        Row: {
          granted_at: string
          granted_by: string | null
          id: string
          is_active: boolean
          revoked_at: string | null
          revoked_by: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          granted_by?: string | null
          id?: string
          is_active?: boolean
          revoked_at?: string | null
          revoked_by?: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          id?: string
          is_active?: boolean
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          address: Json | null
          alternate_phone: string | null
          avatar_path: string | null
          blood_group: string | null
          created_at: string
          date_of_birth: string | null
          email: string | null
          emergency_contact_name: string | null
          emergency_contact_number: string | null
          full_name: string
          gender: string | null
          id: string
          last_active_at: string | null
          locale: string
          phone: string | null
          preferred_name: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: Json | null
          alternate_phone?: string | null
          avatar_path?: string | null
          blood_group?: string | null
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_number?: string | null
          full_name: string
          gender?: string | null
          id: string
          last_active_at?: string | null
          locale?: string
          phone?: string | null
          preferred_name?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          address?: Json | null
          alternate_phone?: string | null
          avatar_path?: string | null
          blood_group?: string | null
          created_at?: string
          date_of_birth?: string | null
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_number?: string | null
          full_name?: string
          gender?: string | null
          id?: string
          last_active_at?: string | null
          locale?: string
          phone?: string | null
          preferred_name?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      properties: {
        Row: {
          address_line_1: string
          address_line_2: string | null
          brand_primary_color: string | null
          brand_secondary_color: string | null
          city: string
          country_code: string
          created_at: string
          deleted_at: string | null
          email: string | null
          gate_pass_escalation_minutes: number | null
          gender_policy: string
          id: string
          landmark: string | null
          latitude: number | null
          logo_path: string | null
          longitude: number | null
          name: string
          organization_id: string
          phone: string | null
          postal_code: string
          property_type: string
          settings: NonNullable<Json>
          slug: string
          state: string
          status: string
          tenant_id: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address_line_1: string
          address_line_2?: string | null
          brand_primary_color?: string | null
          brand_secondary_color?: string | null
          city: string
          country_code?: string
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          gate_pass_escalation_minutes?: number | null
          gender_policy?: string
          id?: string
          landmark?: string | null
          latitude?: number | null
          logo_path?: string | null
          longitude?: number | null
          name: string
          organization_id: string
          phone?: string | null
          postal_code: string
          property_type?: string
          settings?: NonNullable<Json>
          slug: string
          state: string
          status?: string
          tenant_id: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          address_line_1?: string
          address_line_2?: string | null
          brand_primary_color?: string | null
          brand_secondary_color?: string | null
          city?: string
          country_code?: string
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          gate_pass_escalation_minutes?: number | null
          gender_policy?: string
          id?: string
          landmark?: string | null
          latitude?: number | null
          logo_path?: string | null
          longitude?: number | null
          name?: string
          organization_id?: string
          phone?: string | null
          postal_code?: string
          property_type?: string
          settings?: NonNullable<Json>
          slug?: string
          state?: string
          status?: string
          tenant_id?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "properties_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "properties_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      property_staff: {
        Row: {
          block_id: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          designation: string
          email: string | null
          full_name: string
          id: string
          joined_on: string | null
          notes: string | null
          phone: string | null
          property_id: string
          shift_end: string | null
          shift_name: string | null
          shift_start: string | null
          status: string
          tenant_id: string
          updated_at: string
          user_id: string | null
          work_area: string | null
        }
        ComputedFields: never
        Insert: {
          block_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          designation: string
          email?: string | null
          full_name: string
          id?: string
          joined_on?: string | null
          notes?: string | null
          phone?: string | null
          property_id: string
          shift_end?: string | null
          shift_name?: string | null
          shift_start?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
          user_id?: string | null
          work_area?: string | null
        }
        Update: {
          block_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          designation?: string
          email?: string | null
          full_name?: string
          id?: string
          joined_on?: string | null
          notes?: string | null
          phone?: string | null
          property_id?: string
          shift_end?: string | null
          shift_name?: string | null
          shift_start?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
          user_id?: string | null
          work_area?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "property_staff_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_staff_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_staff_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      property_staff_attendance: {
        Row: {
          attendance_date: string
          id: string
          marked_at: string
          marked_by: string | null
          note: string | null
          property_id: string
          staff_id: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          attendance_date: string
          id?: string
          marked_at?: string
          marked_by?: string | null
          note?: string | null
          property_id: string
          staff_id: string
          status: string
          tenant_id: string
        }
        Update: {
          attendance_date?: string
          id?: string
          marked_at?: string
          marked_by?: string | null
          note?: string | null
          property_id?: string
          staff_id?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_staff_attendance_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_staff_attendance_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "property_staff"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_staff_attendance_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limits: {
        Row: {
          bucket_key: string
          counter: number
          created_at: string
          expires_at: string
          id: string
          updated_at: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          bucket_key: string
          counter?: number
          created_at?: string
          expires_at: string
          id?: string
          updated_at?: string
          window_start: string
        }
        Update: {
          bucket_key?: string
          counter?: number
          created_at?: string
          expires_at?: string
          id?: string
          updated_at?: string
          window_start?: string
        }
        Relationships: []
      }
      refunds: {
        Row: {
          allocation_id: string | null
          amount_paise: number
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          client_request_id: string | null
          completed_at: string | null
          created_at: string
          currency: string
          decision_reason: string | null
          expected_completion_at: string | null
          failure_reason: string | null
          gateway_refund_id: string | null
          id: string
          initiated_at: string
          initiated_by: string
          last_attempt_at: string | null
          last_error: string | null
          mode: string
          payment_id: string
          processed_by: string | null
          processing_started_at: string | null
          processing_started_by: string | null
          property_id: string
          provider: string | null
          provider_refund_ref: string | null
          provider_status: string | null
          reason: string
          refund_number: string
          requires_deposit_clearance: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          verification_notes: string | null
          verified_at: string | null
          verified_by: string | null
        }
        ComputedFields: never
        Insert: {
          allocation_id?: string | null
          amount_paise: number
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          client_request_id?: string | null
          completed_at?: string | null
          created_at?: string
          currency?: string
          decision_reason?: string | null
          expected_completion_at?: string | null
          failure_reason?: string | null
          gateway_refund_id?: string | null
          id?: string
          initiated_at?: string
          initiated_by: string
          last_attempt_at?: string | null
          last_error?: string | null
          mode: string
          payment_id: string
          processed_by?: string | null
          processing_started_at?: string | null
          processing_started_by?: string | null
          property_id: string
          provider?: string | null
          provider_refund_ref?: string | null
          provider_status?: string | null
          reason: string
          refund_number: string
          requires_deposit_clearance?: boolean
          status?: string
          student_id: string
          tenant_id: string
          updated_at?: string
          verification_notes?: string | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          allocation_id?: string | null
          amount_paise?: number
          approved_at?: string | null
          approved_by?: string | null
          attempt_count?: number
          client_request_id?: string | null
          completed_at?: string | null
          created_at?: string
          currency?: string
          decision_reason?: string | null
          expected_completion_at?: string | null
          failure_reason?: string | null
          gateway_refund_id?: string | null
          id?: string
          initiated_at?: string
          initiated_by?: string
          last_attempt_at?: string | null
          last_error?: string | null
          mode?: string
          payment_id?: string
          processed_by?: string | null
          processing_started_at?: string | null
          processing_started_by?: string | null
          property_id?: string
          provider?: string | null
          provider_refund_ref?: string | null
          provider_status?: string | null
          reason?: string
          refund_number?: string
          requires_deposit_clearance?: boolean
          status?: string
          student_id?: string
          tenant_id?: string
          updated_at?: string
          verification_notes?: string | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "refunds_allocation_id_fkey"
            columns: ["allocation_id"]
            isOneToOne: false
            referencedRelation: "allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_processed_by_fkey"
            columns: ["processed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_processing_started_by_fkey"
            columns: ["processing_started_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      role_assignments: {
        Row: {
          block_id: string | null
          employee_id: string | null
          granted_at: string
          granted_by: string | null
          id: string
          is_active: boolean
          notes: string | null
          permissions: NonNullable<Json>
          property_id: string | null
          revoked_at: string | null
          revoked_by: string | null
          role: Database["public"]["Enums"]["app_role"]
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          block_id?: string | null
          employee_id?: string | null
          granted_at?: string
          granted_by?: string | null
          id?: string
          is_active?: boolean
          notes?: string | null
          permissions?: NonNullable<Json>
          property_id?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role: Database["public"]["Enums"]["app_role"]
          tenant_id: string
          user_id: string
        }
        Update: {
          block_id?: string | null
          employee_id?: string | null
          granted_at?: string
          granted_by?: string | null
          id?: string
          is_active?: boolean
          notes?: string | null
          permissions?: NonNullable<Json>
          property_id?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_assignments_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_assignments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      rooms: {
        Row: {
          amenities: NonNullable<Json>
          base_rent_paise: number | null
          block_id: string | null
          capacity: number
          created_at: string
          currency: string
          deleted_at: string | null
          floor_id: string
          id: string
          notes: string | null
          property_id: string
          room_number: string
          room_type: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amenities?: NonNullable<Json>
          base_rent_paise?: number | null
          block_id?: string | null
          capacity: number
          created_at?: string
          currency?: string
          deleted_at?: string | null
          floor_id: string
          id?: string
          notes?: string | null
          property_id: string
          room_number: string
          room_type?: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amenities?: NonNullable<Json>
          base_rent_paise?: number | null
          block_id?: string | null
          capacity?: number
          created_at?: string
          currency?: string
          deleted_at?: string | null
          floor_id?: string
          id?: string
          notes?: string | null
          property_id?: string
          room_number?: string
          room_type?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rooms_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rooms_floor_id_fkey"
            columns: ["floor_id"]
            isOneToOne: false
            referencedRelation: "floors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rooms_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rooms_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      student_guardians: {
        Row: {
          can_approve_gate_pass: boolean
          can_create_complaints: boolean
          can_edit_own_complaints: boolean
          can_pay_fees: boolean
          can_view_attendance: boolean
          can_view_child_profile: boolean
          can_view_complaints: boolean
          can_view_documents: boolean
          can_view_finance: boolean
          can_view_gate_events: boolean
          can_view_notices: boolean
          can_view_room_allocation: boolean
          created_by: string | null
          guardian_id: string
          id: string
          is_emergency_contact: boolean
          is_primary: boolean
          linked_at: string
          portal_access_enabled: boolean
          relationship: string
          student_id: string
          tenant_id: string
          unlinked_at: string | null
        }
        ComputedFields: never
        Insert: {
          can_approve_gate_pass?: boolean
          can_create_complaints?: boolean
          can_edit_own_complaints?: boolean
          can_pay_fees?: boolean
          can_view_attendance?: boolean
          can_view_child_profile?: boolean
          can_view_complaints?: boolean
          can_view_documents?: boolean
          can_view_finance?: boolean
          can_view_gate_events?: boolean
          can_view_notices?: boolean
          can_view_room_allocation?: boolean
          created_by?: string | null
          guardian_id: string
          id?: string
          is_emergency_contact?: boolean
          is_primary?: boolean
          linked_at?: string
          portal_access_enabled?: boolean
          relationship: string
          student_id: string
          tenant_id: string
          unlinked_at?: string | null
        }
        Update: {
          can_approve_gate_pass?: boolean
          can_create_complaints?: boolean
          can_edit_own_complaints?: boolean
          can_pay_fees?: boolean
          can_view_attendance?: boolean
          can_view_child_profile?: boolean
          can_view_complaints?: boolean
          can_view_documents?: boolean
          can_view_finance?: boolean
          can_view_gate_events?: boolean
          can_view_notices?: boolean
          can_view_room_allocation?: boolean
          created_by?: string | null
          guardian_id?: string
          id?: string
          is_emergency_contact?: boolean
          is_primary?: boolean
          linked_at?: string
          portal_access_enabled?: boolean
          relationship?: string
          student_id?: string
          tenant_id?: string
          unlinked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fk_student_guardians_student"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_guardians_guardian_id_fkey"
            columns: ["guardian_id"]
            isOneToOne: false
            referencedRelation: "guardians"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_guardians_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      students: {
        Row: {
          academic_institute: string | null
          academic_year: string | null
          admission_number: string
          course_name: string | null
          created_at: string
          created_by: string | null
          date_of_birth: string | null
          deleted_at: string | null
          deleted_by: string | null
          email: string | null
          full_name: string
          gender: string | null
          id: string
          is_minor: boolean
          joined_at: string | null
          metadata: NonNullable<Json>
          moved_out_at: string | null
          phone: string | null
          photo_path: string | null
          portal_access_enabled: boolean
          profile_id: string | null
          property_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          academic_institute?: string | null
          academic_year?: string | null
          admission_number: string
          course_name?: string | null
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          email?: string | null
          full_name: string
          gender?: string | null
          id?: string
          is_minor?: boolean
          joined_at?: string | null
          metadata?: NonNullable<Json>
          moved_out_at?: string | null
          phone?: string | null
          photo_path?: string | null
          portal_access_enabled?: boolean
          profile_id?: string | null
          property_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          academic_institute?: string | null
          academic_year?: string | null
          admission_number?: string
          course_name?: string | null
          created_at?: string
          created_by?: string | null
          date_of_birth?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          email?: string | null
          full_name?: string
          gender?: string | null
          id?: string
          is_minor?: boolean
          joined_at?: string | null
          metadata?: NonNullable<Json>
          moved_out_at?: string | null
          phone?: string | null
          photo_path?: string | null
          portal_access_enabled?: boolean
          profile_id?: string | null
          property_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "students_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "students_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "students_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_cancellations: {
        Row: {
          additional_feedback: string | null
          cancellation_reason: string
          cancellation_reason_other: string | null
          cancelled_at: string
          cancelled_by: string
          continue_in_future: boolean | null
          created_at: string
          id: string
          subscription_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          additional_feedback?: string | null
          cancellation_reason: string
          cancellation_reason_other?: string | null
          cancelled_at?: string
          cancelled_by: string
          continue_in_future?: boolean | null
          created_at?: string
          id?: string
          subscription_id: string
          tenant_id: string
        }
        Update: {
          additional_feedback?: string | null
          cancellation_reason?: string
          cancellation_reason_other?: string | null
          cancelled_at?: string
          cancelled_by?: string
          continue_in_future?: boolean | null
          created_at?: string
          id?: string
          subscription_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_cancellations_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_cancellations_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_cancellations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          cancelled_at: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          custom_price_paise: number | null
          id: string
          plan_id: string
          provider: string | null
          provider_customer_ref: string | null
          provider_subscription_ref: string | null
          starts_at: string
          status: string
          tenant_id: string
          trial_ends_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean
          cancelled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          custom_price_paise?: number | null
          id?: string
          plan_id: string
          provider?: string | null
          provider_customer_ref?: string | null
          provider_subscription_ref?: string | null
          starts_at: string
          status?: string
          tenant_id: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Update: {
          cancel_at_period_end?: boolean
          cancelled_at?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          custom_price_paise?: number | null
          id?: string
          plan_id?: string
          provider?: string | null
          provider_customer_ref?: string | null
          provider_subscription_ref?: string | null
          starts_at?: string
          status?: string
          tenant_id?: string
          trial_ends_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      support_sessions: {
        Row: {
          access_mode: string
          consent_recorded: boolean
          created_at: string
          ended_at: string | null
          ended_reason: string | null
          expires_at: string
          id: string
          reason: string
          started_at: string
          super_admin_user_id: string
          support_reference: string | null
          target_user_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          access_mode: string
          consent_recorded?: boolean
          created_at?: string
          ended_at?: string | null
          ended_reason?: string | null
          expires_at: string
          id?: string
          reason: string
          started_at: string
          super_admin_user_id: string
          support_reference?: string | null
          target_user_id: string
          tenant_id: string
        }
        Update: {
          access_mode?: string
          consent_recorded?: boolean
          created_at?: string
          ended_at?: string | null
          ended_reason?: string | null
          expires_at?: string
          id?: string
          reason?: string
          started_at?: string
          super_admin_user_id?: string
          support_reference?: string | null
          target_user_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      support_ticket_messages: {
        Row: {
          author_id: string
          created_at: string
          id: string
          is_internal_note: boolean
          message: string
          tenant_id: string
          ticket_id: string
        }
        ComputedFields: never
        Insert: {
          author_id: string
          created_at?: string
          id?: string
          is_internal_note?: boolean
          message: string
          tenant_id: string
          ticket_id: string
        }
        Update: {
          author_id?: string
          created_at?: string
          id?: string
          is_internal_note?: boolean
          message?: string
          tenant_id?: string
          ticket_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_ticket_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_ticket_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_ticket_messages_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      support_tickets: {
        Row: {
          assigned_to: string | null
          category: string
          closed_at: string | null
          created_at: string
          created_by: string
          description: string
          id: string
          priority: string
          resolution_note: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          subject: string
          support_session_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          category: string
          closed_at?: string | null
          created_at?: string
          created_by: string
          description: string
          id?: string
          priority?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          subject: string
          support_session_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          category?: string
          closed_at?: string | null
          created_at?: string
          created_by?: string
          description?: string
          id?: string
          priority?: string
          resolution_note?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          subject?: string
          support_session_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_tickets_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_tickets_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_tickets_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_tickets_support_session_id_fkey"
            columns: ["support_session_id"]
            isOneToOne: false
            referencedRelation: "support_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_tickets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_feature_overrides: {
        Row: {
          configuration: NonNullable<Json>
          created_at: string
          created_by: string
          enabled: boolean
          expires_at: string | null
          feature_key: string
          id: string
          limit_value: number | null
          reason: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          configuration?: NonNullable<Json>
          created_at?: string
          created_by: string
          enabled: boolean
          expires_at?: string | null
          feature_key: string
          id?: string
          limit_value?: number | null
          reason: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          configuration?: NonNullable<Json>
          created_at?: string
          created_by?: string
          enabled?: boolean
          expires_at?: string | null
          feature_key?: string
          id?: string
          limit_value?: number | null
          reason?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_feature_overrides_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_memberships: {
        Row: {
          created_at: string
          id: string
          invited_at: string | null
          invited_by: string | null
          joined_at: string | null
          revoked_at: string | null
          status: string
          tenant_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          invited_at?: string | null
          invited_by?: string | null
          joined_at?: string | null
          revoked_at?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          invited_at?: string | null
          invited_by?: string | null
          joined_at?: string | null
          revoked_at?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_memberships_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          cancelled_at: string | null
          created_at: string
          default_currency: string
          default_locale: string
          display_name: string
          id: string
          legal_name: string | null
          onboarding_status: string
          slug: string
          status: string
          suspended_at: string | null
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          created_at?: string
          default_currency?: string
          default_locale?: string
          display_name: string
          id?: string
          legal_name?: string | null
          onboarding_status?: string
          slug: string
          status?: string
          suspended_at?: string | null
          timezone?: string
          updated_at?: string
        }
        Update: {
          cancelled_at?: string | null
          created_at?: string
          default_currency?: string
          default_locale?: string
          display_name?: string
          id?: string
          legal_name?: string | null
          onboarding_status?: string
          slug?: string
          status?: string
          suspended_at?: string | null
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      visitors: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          checked_in_at: string | null
          checked_out_at: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          expected_at: string | null
          host_student_id: string
          id: string
          id_document_id: string | null
          name: string
          phone: string
          photo_document_id: string | null
          property_id: string
          purpose: string
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          checked_in_at?: string | null
          checked_out_at?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          expected_at?: string | null
          host_student_id: string
          id?: string
          id_document_id?: string | null
          name: string
          phone: string
          photo_document_id?: string | null
          property_id: string
          purpose: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          checked_in_at?: string | null
          checked_out_at?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          expected_at?: string | null
          host_student_id?: string
          id?: string
          id_document_id?: string | null
          name?: string
          phone?: string
          photo_document_id?: string | null
          property_id?: string
          purpose?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitors_host_student_id_fkey"
            columns: ["host_student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visitors_id_document_id_fkey"
            columns: ["id_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visitors_photo_document_id_fkey"
            columns: ["photo_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visitors_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visitors_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_events: {
        Row: {
          error: string | null
          event_id: string
          event_type: string | null
          id: string
          payload: NonNullable<Json>
          processed_at: string | null
          provider: string
          received_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          error?: string | null
          event_id: string
          event_type?: string | null
          id?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          provider: string
          received_at?: string
          status?: string
        }
        Update: {
          error?: string | null
          event_id?: string
          event_type?: string | null
          id?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          provider?: string
          received_at?: string
          status?: string
        }
        Relationships: []
      }
    }
    Views: {
      v_attendance_monthly_summary: {
        Row: {
          absent_days: number | null
          attendance_pct: number | null
          block_id: string | null
          late_days: number | null
          leave_days: number | null
          marked_days: number | null
          month: string | null
          out_pass_days: number | null
          present_days: number | null
          property_id: string | null
          student_id: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "attendance_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      v_complaint_comments_feed: {
        Row: {
          author_full_name: string | null
          author_role: string | null
          author_user_id: string | null
          body: string | null
          complaint_id: string | null
          created_at: string | null
          id: string | null
          is_anonymous_author: boolean | null
          property_id: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "complaint_comments_complaint_id_fkey"
            columns: ["complaint_id"]
            isOneToOne: false
            referencedRelation: "complaints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_complaint_id_fkey"
            columns: ["complaint_id"]
            isOneToOne: false
            referencedRelation: "v_complaints_feed"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaint_comments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      v_complaint_sla_summary: {
        Row: {
          assigned_to: string | null
          breached: number | null
          category_id: string | null
          property_id: string | null
          resolved_total: number | null
          resolved_within_sla: number | null
          sla_compliance_pct: number | null
          tenant_id: string | null
          total_complaints: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "complaints_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "complaint_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      v_complaints_feed: {
        Row: {
          assigned_at: string | null
          assigned_to: string | null
          bed_id: string | null
          block_id: string | null
          block_name: string | null
          category_id: string | null
          category_name: string | null
          closed_at: string | null
          complaint_number: string | null
          created_at: string | null
          description: string | null
          id: string | null
          is_anonymous: boolean | null
          priority: string | null
          property_id: string | null
          rating: number | null
          rating_comment: string | null
          reopen_until: string | null
          resolution_summary: string | null
          resolved_at: string | null
          resolved_by: string | null
          room_id: string | null
          room_number: string | null
          sla_breached_at: string | null
          sla_due_at: string | null
          status: string | null
          student_admission_number: string | null
          student_avatar_path: string | null
          student_full_name: string | null
          student_id: string | null
          student_profile_id: string | null
          tenant_id: string | null
          title: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "complaints_bed_id_fkey"
            columns: ["bed_id"]
            isOneToOne: false
            referencedRelation: "beds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "complaint_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "complaints_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      v_invoice_aging: {
        Row: {
          aging_bucket: string | null
          balance_paise: number | null
          days_overdue: number | null
          due_date: string | null
          id: string | null
          invoice_number: string | null
          issue_date: string | null
          paid_paise: number | null
          property_id: string | null
          status: string | null
          student_id: string | null
          tenant_id: string | null
          total_paise: number | null
        }
        ComputedFields: never
        Insert: {
          aging_bucket?: never
          balance_paise?: number | null
          days_overdue?: never
          due_date?: string | null
          id?: string | null
          invoice_number?: string | null
          issue_date?: string | null
          paid_paise?: number | null
          property_id?: string | null
          status?: string | null
          student_id?: string | null
          tenant_id?: string | null
          total_paise?: number | null
        }
        Update: {
          aging_bucket?: never
          balance_paise?: number | null
          days_overdue?: never
          due_date?: string | null
          id?: string | null
          invoice_number?: string | null
          issue_date?: string | null
          paid_paise?: number | null
          property_id?: string | null
          status?: string | null
          student_id?: string | null
          tenant_id?: string | null
          total_paise?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "students"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      v_occupancy_summary: {
        Row: {
          block_id: string | null
          blocked_beds: number | null
          maintenance_beds: number | null
          occupancy_pct: number | null
          occupied_beds: number | null
          property_id: string | null
          tenant_id: string | null
          total_beds: number | null
          vacant_beds: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "beds_block_id_fkey"
            columns: ["block_id"]
            isOneToOne: false
            referencedRelation: "blocks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "beds_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      activate_allocation: {
        Args: { p_allocation_id: string }
        Returns: undefined
      }
      advance_allocation_after_signing: {
        Args: { p_agreement_id: string }
        Returns: undefined
      }
      attendance_room_counts: {
        Args: { p_property_id: string }
        Returns: {
          room_id: string
          room_number: string
          student_count: number
        }[]
      }
      can_access_conversation: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_allocations: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_create_attendance: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_create_fee_plans: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_gate_passes: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_create_invoices: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_payments: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_rooms_beds: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_students: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_create_visitors: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_delete_attendance: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_delete_fee_plans: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_delete_gate_passes: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_delete_invoices: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_delete_own_recent_complaint_media: {
        Args: { _object_name: string; _user_id: string }
        Returns: boolean
      }
      can_delete_payments: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_delete_rooms_beds: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_delete_students: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_delete_visitors: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_allocations: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_edit_attendance: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_edit_fee_plans: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_gate_passes: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_edit_invoices: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_payments: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_rooms_beds: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_edit_students: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_edit_visitors: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_attach_complaint_document: {
        Args: {
          _complaint_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_guardian_attach_complaint_media: {
        Args: { _object_name: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_create_complaints: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_edit_own_complaints: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_view_child_profile: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_view_complaint_document: {
        Args: { _complaint_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_view_complaint_media: {
        Args: { _object_name: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_view_documents: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_view_notices: {
        Args: { _property_id: string; _user_id: string }
        Returns: boolean
      }
      can_guardian_view_room_allocation: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_complaints: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_manage_feedback: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_gate_events: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_mess_menus: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_notices: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_manage_refunds: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_override_reopen_complaint: {
        Args: { _property_id: string; _tenant_id: string }
        Returns: boolean
      }
      can_process_refunds: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_read_profile_avatar: {
        Args: { p_owner_folder: string }
        Returns: boolean
      }
      can_student_attach_complaint_document: {
        Args: {
          _complaint_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_student_edit_complaints: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_edit_finance: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_edit_gate_passes: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_edit_mess: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_edit_profile: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_view_attendance: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_view_complaint_document: {
        Args: { _complaint_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_view_complaints: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_view_finance: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_view_gate_passes: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_view_mess: { Args: { _user_id: string }; Returns: boolean }
      can_student_view_mess_feedback: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_student_view_notices: { Args: { _user_id: string }; Returns: boolean }
      can_student_view_profile: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      can_verify_refunds: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_allocations: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_attendance: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      can_view_complaints: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_fee_plans: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_gate_passes: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_invoices: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_payments: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_rooms_beds: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_students: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      can_view_visitors: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      check_rate_limit: {
        Args: {
          p_bucket_key: string
          p_limit: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      complete_move_out: {
        Args: { p_actual_end_date: string; p_allocation_id: string }
        Returns: undefined
      }
      earliest_move_out_date: {
        Args: { p_allocation_id: string }
        Returns: string
      }
      find_profile_id_by_phone: { Args: { p_phone: string }; Returns: string }
      fn_accountant_has_explicit_key: {
        Args: { _keys: string[]; _property_id: string; _tenant_id: string }
        Returns: boolean
      }
      fn_accountant_reads_guardian: {
        Args: { _guardian_id: string }
        Returns: boolean
      }
      fn_accountant_reads_student_link: {
        Args: { _student_id: string }
        Returns: boolean
      }
      fn_accountant_reads_student_rows: {
        Args: { _property_id: string; _tenant_id: string }
        Returns: boolean
      }
      fn_activate_my_invites: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_add_student_charge: {
        Args: {
          p_amount_paise: number
          p_cheque_date?: string
          p_due_date: string
          p_note: string
          p_payment_amount_paise?: number
          p_payment_mode?: string
          p_payment_reference?: string
          p_request_id?: string
          p_student_id: string
        }
        Returns: Json
      }
      fn_add_support_ticket_reply: {
        Args: { p_message: string; p_ticket_id: string }
        Returns: {
          author_id: string
          created_at: string
          id: string
          is_internal_note: boolean
          message: string
          tenant_id: string
          ticket_id: string
        }
        SetofOptions: {
          from: "*"
          to: "support_ticket_messages"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_admin_answers_for_guardian: {
        Args: { p_guardian_id: string; p_tenant_id: string; p_user_id: string }
        Returns: boolean
      }
      fn_admin_reopen_complaint: {
        Args: { p_complaint_id: string; p_reason: string }
        Returns: undefined
      }
      fn_admin_update_complaint: {
        Args: { p_complaint_id: string; p_patch: Json }
        Returns: Json
      }
      fn_admit_student: {
        Args: {
          p_academic_institute?: string
          p_academic_year?: string
          p_admission_number: string
          p_bed_id?: string
          p_cheque_date?: string
          p_course_name?: string
          p_date_of_birth?: string
          p_deposit_paise?: number
          p_dues_due_date?: string
          p_dues_note?: string
          p_email?: string
          p_fee_plan_id?: string
          p_full_name: string
          p_gender?: string
          p_guardian_email?: string
          p_guardian_name?: string
          p_guardian_phone?: string
          p_guardian_relationship?: string
          p_initial_status?: string
          p_is_minor?: boolean
          p_opening_dues_paise?: number
          p_payment_amount_paise?: number
          p_payment_mode?: string
          p_payment_reference?: string
          p_phone?: string
          p_property_id: string
          p_rent_paise?: number
          p_request_id?: string
          p_start_date?: string
          p_tenant_id: string
        }
        Returns: Json
      }
      fn_aging_buckets: {
        Args: { p_property_id: string }
        Returns: {
          aging_bucket: string
          balance_paise: number
          invoice_count: number
        }[]
      }
      fn_aging_invoices: {
        Args: { p_limit?: number; p_offset?: number; p_property_id: string }
        Returns: {
          aging_bucket: string
          balance_paise: number
          days_overdue: number
          due_date: string
          id: string
          invoice_number: string
          status: string
          student_name: string
          total_count: number
        }[]
      }
      fn_alert_payment_capture_health: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_allocate_student_bed: {
        Args: {
          p_bed_id: string
          p_billing_cycle_day?: number
          p_deposit_snapshot_paise?: number
          p_expected_end_date?: string
          p_fee_plan_id: string
          p_lock_in_until?: string
          p_notice_period_days?: number
          p_rent_snapshot_paise: number
          p_request_id?: string
          p_start_date: string
          p_student_id: string
        }
        Returns: Json
      }
      fn_apply_leave_to_attendance: {
        Args: { p_actor: string; p_request_id: string }
        Returns: number
      }
      fn_approve_refund: {
        Args: { p_decision: string; p_reason?: string; p_refund_id: string }
        Returns: {
          allocation_id: string | null
          amount_paise: number
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          client_request_id: string | null
          completed_at: string | null
          created_at: string
          currency: string
          decision_reason: string | null
          expected_completion_at: string | null
          failure_reason: string | null
          gateway_refund_id: string | null
          id: string
          initiated_at: string
          initiated_by: string
          last_attempt_at: string | null
          last_error: string | null
          mode: string
          payment_id: string
          processed_by: string | null
          processing_started_at: string | null
          processing_started_by: string | null
          property_id: string
          provider: string | null
          provider_refund_ref: string | null
          provider_status: string | null
          reason: string
          refund_number: string
          requires_deposit_clearance: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          verification_notes: string | null
          verified_at: string | null
          verified_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "refunds"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_archive_student: { Args: { p_student_id: string }; Returns: undefined }
      fn_assign_hostel_admin: {
        Args: {
          p_property_id?: string
          p_target_user_id: string
          p_tenant_id: string
        }
        Returns: Json
      }
      fn_attendance_daily_counts: {
        Args: { p_from: string; p_property_id: string; p_to: string }
        Returns: {
          absent: number
          att_date: string
          attended: number
          on_leave: number
        }[]
      }
      fn_attendance_day_roster: {
        Args: {
          p_block_id?: string
          p_date: string
          p_floor_id?: string
          p_limit?: number
          p_offset?: number
          p_property_id: string
          p_room_id?: string
          p_search?: string
          p_status?: string
        }
        Returns: Json
      }
      fn_attendance_monthly_report: {
        Args: { p_month: string; p_property_id: string }
        Returns: {
          absent_days: number
          attendance_pct: number
          block_id: string
          late_days: number
          leave_days: number
          marked_days: number
          month: string
          out_pass_days: number
          present_days: number
          property_id: string
          student_id: string
          tenant_id: string
        }[]
      }
      fn_background_job_lease: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      fn_can_manage_bed_status: {
        Args: { _block_id: string; _property_id: string; _tenant_id: string }
        Returns: boolean
      }
      fn_can_opt_in_gate_alerts: {
        Args: { p_tenant_id: string; p_user_id: string }
        Returns: boolean
      }
      fn_cancel_own_subscription: {
        Args: {
          p_additional_feedback?: string
          p_cancellation_reason: string
          p_cancellation_reason_other?: string
          p_continue_in_future?: boolean
          p_tenant_id: string
        }
        Returns: Json
      }
      fn_claim_background_jobs: {
        Args: { p_job_type: string; p_limit: number; p_worker: string }
        Returns: {
          attempt_count: number
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string
          job_type: string
          last_error: string | null
          locked_at: string | null
          locked_by: string | null
          max_attempts: number
          payload: NonNullable<Json>
          priority: number
          property_id: string | null
          run_after: string
          status: string
          tenant_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "background_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      fn_claim_easebuzz_orders: {
        Args: { p_env: string; p_limit?: number }
        Returns: {
          created_at: string
          id: string
          provider_order_ref: string
          status: string
        }[]
      }
      fn_claim_easebuzz_refunds: {
        Args: { p_env: string; p_limit?: number }
        Returns: {
          easebuzz_id: string
          gateway_refund_id: string
          id: string
          provider_refund_ref: string
          provider_status: string
        }[]
      }
      fn_claim_refund_gateway_attempt: {
        Args: { p_refund_id: string; p_window_seconds?: number }
        Returns: boolean
      }
      fn_cleanup_background_jobs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_cleanup_rate_limits: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_close_own_support_ticket: {
        Args: { p_ticket_id: string }
        Returns: Json
      }
      fn_close_resolved_complaints: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_collection_report: {
        Args: { p_from?: string; p_property_id: string; p_to?: string }
        Returns: {
          as_of: string
          billed_paise: number
          collected_paise: number
          collection_rate_pct: number
          due_unpaid_count: number
          eligible_invoice_count: number
          overdue_balance_paise: number
          overdue_count: number
          overdue_pct: number
          pending_paise: number
          received_paise: number
          refunded_paise: number
        }[]
      }
      fn_collection_series: {
        Args: {
          p_from: string
          p_granularity?: string
          p_property_id: string
          p_to: string
        }
        Returns: {
          collected_paise: number
          period: string
          received_paise: number
          refunded_paise: number
        }[]
      }
      fn_collection_totals: {
        Args: {
          p_month_start: string
          p_property_id: string
          p_today_start: string
          p_week_start: string
        }
        Returns: {
          month_paise: number
          today_paise: number
          week_paise: number
        }[]
      }
      fn_complaint_classify_priority: {
        Args: {
          _category_default?: string
          _description: string
          _title: string
        }
        Returns: string
      }
      fn_complaint_comment_author_role: {
        Args: { p_complaint_id: string; p_user_id: string }
        Returns: string
      }
      fn_complaint_reopen_override_active: {
        Args: { _complaint_id: string }
        Returns: boolean
      }
      fn_complaint_resolved_by_support: {
        Args: { _complaint_id: string }
        Returns: boolean
      }
      fn_complaint_tab_counts: {
        Args: {
          p_block_id?: string
          p_category_id?: string
          p_mine_for?: string
          p_priority?: string
          p_property_id: string
          p_q?: string
          p_resolved_since: string
          p_unresolved_only?: boolean
          p_urgent_only?: boolean
        }
        Returns: {
          all_count: number
          assigned_count: number
          cancelled_count: number
          closed_count: number
          in_progress_count: number
          open_count: number
          resolved_count: number
          resolved_since_count: number
          sla_breached_count: number
          unresolved_count: number
        }[]
      }
      fn_complete_refund: {
        Args: {
          p_decision: string
          p_failure_reason?: string
          p_provider_refund_ref?: string
          p_refund_id: string
        }
        Returns: {
          allocation_id: string | null
          amount_paise: number
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          client_request_id: string | null
          completed_at: string | null
          created_at: string
          currency: string
          decision_reason: string | null
          expected_completion_at: string | null
          failure_reason: string | null
          gateway_refund_id: string | null
          id: string
          initiated_at: string
          initiated_by: string
          last_attempt_at: string | null
          last_error: string | null
          mode: string
          payment_id: string
          processed_by: string | null
          processing_started_at: string | null
          processing_started_by: string | null
          property_id: string
          provider: string | null
          provider_refund_ref: string | null
          provider_status: string | null
          reason: string
          refund_number: string
          requires_deposit_clearance: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          verification_notes: string | null
          verified_at: string | null
          verified_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "refunds"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_create_room_with_beds: {
        Args: {
          p_base_rent_paise?: number
          p_capacity: number
          p_floor_id: string
          p_room_number: string
          p_room_type: string
        }
        Returns: Json
      }
      fn_decide_gate_pass: {
        Args: { p_decision: string; p_pass_id: string; p_reason?: string }
        Returns: {
          actual_in_at: string | null
          actual_out_at: string | null
          block_id: string | null
          created_at: string
          created_by: string | null
          decision_reason: string | null
          deleted_at: string | null
          destination: string | null
          expected_in_at: string
          id: string
          manual_code_hash: string | null
          out_at: string
          parent_approved_at: string | null
          parent_approved_by: string | null
          pass_number: string
          property_id: string
          qr_expires_at: string | null
          qr_token_hash: string | null
          reason: string
          requires_parent_approval: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          warden_approved_at: string | null
          warden_approved_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "gate_passes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_decide_kyc_document: {
        Args: {
          p_decision: string
          p_document_id: string
          p_rejection_reason?: string
        }
        Returns: {
          checksum: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          deleted_by: string | null
          document_type: string
          id: string
          mime_type: string
          original_filename: string
          owner_id: string
          owner_type: string
          property_id: string | null
          rejection_reason: string | null
          size_bytes: number | null
          status: string
          storage_bucket: string
          storage_path: string
          tenant_id: string
          verification_status: string
          verified_at: string | null
          verified_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "documents"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_discard_own_failed_complaint: {
        Args: { p_complaint_id: string }
        Returns: Json
      }
      fn_dispatch_notification: {
        Args: {
          p_channel: string
          p_event_type: string
          p_property_id: string
          p_recipient: Json
          p_reference_id: string
          p_template_key: string
          p_tenant_id: string
          p_variables: Json
        }
        Returns: undefined
      }
      fn_effective_feature: {
        Args: { _feature_key: string; _tenant_id: string }
        Returns: Json
      }
      fn_end_support_session: {
        Args: { _reason: string; _session_id: string }
        Returns: {
          access_mode: string
          consent_recorded: boolean
          created_at: string
          ended_at: string | null
          ended_reason: string | null
          expires_at: string
          id: string
          reason: string
          started_at: string
          super_admin_user_id: string
          support_reference: string | null
          target_user_id: string
          tenant_id: string
        }
        SetofOptions: {
          from: "*"
          to: "support_sessions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_enqueue_in_app_notification: {
        Args: {
          p_event_type: string
          p_idempotency_key: string
          p_payload: Json
          p_property_id: string
          p_recipient_user_id: string
          p_template_key: string
          p_tenant_id: string
        }
        Returns: string
      }
      fn_existing_student_identity_keys: {
        Args: {
          p_emails: string[]
          p_phones: string[]
          p_property_id: string
          p_tenant_id: string
        }
        Returns: Json
      }
      fn_expire_notices: { Args: Record<PropertyKey, never>; Returns: number }
      fn_fanout_notice: { Args: { p_notice_id: string }; Returns: Json }
      fn_finalize_completed_refund: {
        Args: { p_refund_id: string }
        Returns: undefined
      }
      fn_finish_background_job: {
        Args: {
          p_error: string
          p_job_id: string
          p_retry_after_seconds?: number
          p_status: string
        }
        Returns: undefined
      }
      fn_finish_background_jobs: { Args: { p_results: Json }; Returns: number }
      fn_flag_external_refund: {
        Args: {
          p_amount_paise: number
          p_gateway_refund_id: string
          p_gateway_status: string
          p_payment_id: string
        }
        Returns: boolean
      }
      fn_format_property_time: {
        Args: { p_property_id: string; p_ts: string }
        Returns: string
      }
      fn_gate_admin_ids: {
        Args: { p_property_id: string; p_tenant_id: string }
        Returns: string[]
      }
      fn_gate_pass_legs: {
        Args: { p_property_id?: string }
        Returns: {
          block_id: string
          expected_in_at: string
          gate_pass_id: string
          in_at: string
          out_at: string
          pass_number: string
          property_id: string
          student_id: string
          tenant_id: string
          tz: string
        }[]
      }
      fn_gate_warden_actor_exists: {
        Args: {
          p_block_id: string
          p_permission: string
          p_property_id: string
          p_tenant_id: string
        }
        Returns: boolean
      }
      fn_generate_invoices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_get_notification_preferences: {
        Args: { p_tenant_id?: string }
        Returns: Json
      }
      fn_get_platform_metrics: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_has_non_accountant_tenant_role: {
        Args: { _tenant_id: string }
        Returns: boolean
      }
      fn_i_answer_for_guardian: {
        Args: { p_guardian_id: string; p_tenant_id: string }
        Returns: boolean
      }
      fn_import_structure_row: {
        Args: {
          p_base_rent_paise: number
          p_block_code: string
          p_block_name: string
          p_capacity: number
          p_floor_name: string
          p_floor_number: number
          p_property_id: string
          p_room_number: string
          p_room_type: string
        }
        Returns: Json
      }
      fn_invoke_easebuzz_reconcile: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      fn_invoke_notify_dispatch: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      fn_invoke_push_dispatch: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      fn_is_acting_as_student_only: {
        Args: { _tenant: string }
        Returns: boolean
      }
      fn_is_critical_notification: {
        Args: { p_event_type: string }
        Returns: boolean
      }
      fn_is_service_role: { Args: Record<PropertyKey, never>; Returns: boolean }
      fn_is_tenant_staff: { Args: { _tenant_id: string }; Returns: boolean }
      fn_issue_gate_pass_codes: {
        Args: { p_pass_id: string; p_qr_token_hash: string }
        Returns: Json
      }
      fn_link_public_applicant: { Args: { p_user_id: string }; Returns: Json }
      fn_mark_overdue_invoices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_match_verified_account: {
        Args: { p_email: string; p_phone: string }
        Returns: Json
      }
      fn_mess_menu_has_feedback: {
        Args: { p_mess_menu_id: string }
        Returns: boolean
      }
      fn_my_attendance_scope: { Args: { p_property_id: string }; Returns: Json }
      fn_my_conversations: {
        Args: { p_conversation_type?: string; p_limit?: number }
        Returns: {
          conversation_id: string
          last_activity_at: string
          last_message_at: string
          last_message_body: string
          last_read_at: string
          student_full_name: string
          student_id: string
          unread_count: number
          updated_at: string
        }[]
      }
      fn_normalize_e164_phone: { Args: { p_phone: string }; Returns: string }
      fn_note_payment_order_check: {
        Args: {
          p_gateway_status: string
          p_not_paid: boolean
          p_order_id: string
        }
        Returns: string
      }
      fn_notification_opt_in: {
        Args: { p_kind: string; p_tenant_id: string; p_user_id: string }
        Returns: boolean
      }
      fn_notification_preferences_json: {
        Args: { p_tenant_id: string; p_user_id: string }
        Returns: Json
      }
      fn_notification_preferences_tenant: {
        Args: { p_tenant_id: string; p_user_id: string }
        Returns: string
      }
      fn_notification_push_categories: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      fn_notification_push_category: {
        Args: { p_event_type: string }
        Returns: string
      }
      fn_notify_leave_event: {
        Args: {
          p_block_id: string
          p_event: string
          p_key: string
          p_payload: Json
          p_property_id: string
          p_staff_body: string
          p_staff_title: string
          p_student_body: string
          p_student_profile_id: string
          p_student_title: string
          p_tenant_id: string
        }
        Returns: undefined
      }
      fn_notify_move_out_event: {
        Args: {
          p_block_id: string
          p_event: string
          p_key: string
          p_payload: Json
          p_property_id: string
          p_staff_body: string
          p_staff_title: string
          p_student_body: string
          p_student_profile_id: string
          p_student_title: string
          p_tenant_id: string
        }
        Returns: undefined
      }
      fn_open_guardian_link_review: {
        Args: { p_claimant: string; p_guardian_id: string; p_phone: string }
        Returns: boolean
      }
      fn_overdue_out_passes: {
        Args: { p_property_id: string }
        Returns: {
          admission_number: string
          bed_code: string
          expected_in_at: string
          full_name: string
          gate_pass_id: string
          out_at: string
          overdue_minutes: number
          pass_number: string
          room_number: string
          student_id: string
          tz: string
        }[]
      }
      fn_parent_hostel_contacts: {
        Args: { p_student_id: string }
        Returns: Json
      }
      fn_parent_linked_children: {
        Args: Record<PropertyKey, never>
        Returns: {
          guardian_id: string
          link_id: string
          property_id: string
          property_name: string
          student_id: string
          student_name: string
          tenant_id: string
        }[]
      }
      fn_payment_capture_health: {
        Args: { p_days?: number }
        Returns: {
          detail: string
          kind: string
          ref: string
          seen_at: string
          status: string
          tenant_id: string
        }[]
      }
      fn_pending_role_hint: { Args: { p_user_id: string }; Returns: string }
      fn_permanently_delete_student: {
        Args: { p_student_id: string }
        Returns: Json
      }
      fn_post_login_link: { Args: { p_user_id: string }; Returns: Json }
      fn_profile_is_reachable: { Args: { p_user_id: string }; Returns: boolean }
      fn_property_staff_directory: {
        Args: { p_property_id: string; p_user_ids?: string[] }
        Returns: {
          block_id: string
          employee_id: string
          full_name: string
          handles_complaints: boolean
          is_current: boolean
          role: string
          user_id: string
        }[]
      }
      fn_provision_tenant: {
        Args: { p_hostel_name: string }
        Returns: {
          already_existed: boolean
          tenant_id: string
        }[]
      }
      fn_publish_notice_now: { Args: { p_notice_id: string }; Returns: Json }
      fn_publish_scheduled_notices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_push_dispatch_payloads: {
        Args: { p_notification_ids: string[] }
        Returns: {
          event_type: string
          is_read: boolean
          is_readable: boolean
          notification_id: string
          payload: Json
          property_id: string
          recipient_user_id: string
          template_key: string
          tenant_id: string
          tokens: string[]
          unread_count: number
        }[]
      }
      fn_recompute_invoice: {
        Args: { p_invoice_id: string }
        Returns: undefined
      }
      fn_record_cash_payment: {
        Args: {
          p_amount_paise: number
          p_cheque_date?: string
          p_invoice_id: string
          p_mode: string
          p_notes?: string
          p_offline_reference?: string
          p_request_id: string
        }
        Returns: Json
      }
      fn_record_gateway_payment: {
        Args: {
          p_amount_paise: number
          p_mode: string
          p_order_ref: string
          p_payload: Json
          p_payment_ref: string
          p_provider: string
        }
        Returns: Json
      }
      fn_record_push_token_failures: {
        Args: { p_prune_after?: number; p_tokens: string[] }
        Returns: number
      }
      fn_record_refund_gateway_result: {
        Args: {
          p_amount_paise?: number
          p_error?: string
          p_gateway_refund_id: string
          p_gateway_status: string
          p_refund_id: string
        }
        Returns: {
          allocation_id: string | null
          amount_paise: number
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          client_request_id: string | null
          completed_at: string | null
          created_at: string
          currency: string
          decision_reason: string | null
          expected_completion_at: string | null
          failure_reason: string | null
          gateway_refund_id: string | null
          id: string
          initiated_at: string
          initiated_by: string
          last_attempt_at: string | null
          last_error: string | null
          mode: string
          payment_id: string
          processed_by: string | null
          processing_started_at: string | null
          processing_started_by: string | null
          property_id: string
          provider: string | null
          provider_refund_ref: string | null
          provider_status: string | null
          reason: string
          refund_number: string
          requires_deposit_clearance: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          verification_notes: string | null
          verified_at: string | null
          verified_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "refunds"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_register_kyc_document: {
        Args: {
          p_document_type: string
          p_mime_type: string
          p_original_filename: string
          p_size_bytes: number
          p_storage_path: string
          p_student_id: string
        }
        Returns: Json
      }
      fn_register_push_token: {
        Args: {
          p_app_version?: string
          p_device_id?: string
          p_expo_push_token: string
          p_locale?: string
          p_platform: string
          p_tenant_id?: string
        }
        Returns: string
      }
      fn_register_student: {
        Args: {
          p_academic_institute: string
          p_academic_year: string
          p_admission_number: string
          p_course_name: string
          p_date_of_birth: string
          p_email: string
          p_full_name: string
          p_gender: string
          p_guardian_email?: string
          p_guardian_is_emergency: boolean
          p_guardian_name: string
          p_guardian_phone: string
          p_guardian_relationship: string
          p_is_minor: boolean
          p_metadata: Json
          p_phone: string
          p_property_id: string
          p_tenant_id: string
        }
        Returns: Json
      }
      fn_resolve_guardian_link_review: {
        Args: { p_decision: string; p_reason: string; p_review_id: string }
        Returns: Json
      }
      fn_retry_failed_notifications: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_retry_notification: {
        Args: { p_notification_id: string }
        Returns: undefined
      }
      fn_scan_complaint_sla_breaches: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_scan_gate_pass: {
        Args: {
          p_device_id?: string
          p_direction: string
          p_idempotency_key: string
          p_pass_id: string
          p_token: string
        }
        Returns: Json
      }
      fn_scan_gate_pass_by_code: {
        Args: {
          p_code: string
          p_device_id?: string
          p_direction: string
          p_idempotency_key: string
          p_pass_number: string
        }
        Returns: Json
      }
      fn_scan_gate_pass_escalations: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_scan_overdue_gate_passes: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_scan_subscription_expiry: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fn_seed_default_complaint_categories: {
        Args: { p_property_id: string }
        Returns: undefined
      }
      fn_send_fee_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_set_bed_status: {
        Args: {
          p_bed_id: string
          p_maintenance_until?: string
          p_new_status: string
          p_reason?: string
        }
        Returns: Json
      }
      fn_set_student_review_status: {
        Args: { p_reason?: string; p_status: string; p_student_id: string }
        Returns: undefined
      }
      fn_staff_give_notice: {
        Args: {
          p_allocation_id: string
          p_reason: string
          p_remarks?: string
          p_requested_move_out_date: string
        }
        Returns: {
          activated_at: string | null
          actual_end_date: string | null
          agreement_id: string | null
          bed_id: string
          billing_cycle_day: number | null
          block_id: string | null
          client_request_id: string | null
          closed_at: string | null
          created_at: string
          created_by: string | null
          currency: string
          deleted_at: string | null
          deleted_by: string | null
          deposit_snapshot_paise: number
          expected_end_date: string | null
          fee_plan_id: string | null
          floor_id: string
          id: string
          lock_in_until: string | null
          notice_given_at: string | null
          notice_period_days: number
          notice_reason: string | null
          notice_remarks: string | null
          property_id: string
          rent_snapshot_paise: number
          requested_move_out_date: string | null
          room_id: string
          start_date: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "allocations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_staff_upsert_guardian: {
        Args: {
          _email?: string
          _full_name: string
          _phone: string
          _student_id: string
        }
        Returns: string
      }
      fn_start_refund_processing: {
        Args: { p_refund_id: string }
        Returns: {
          allocation_id: string | null
          amount_paise: number
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          client_request_id: string | null
          completed_at: string | null
          created_at: string
          currency: string
          decision_reason: string | null
          expected_completion_at: string | null
          failure_reason: string | null
          gateway_refund_id: string | null
          id: string
          initiated_at: string
          initiated_by: string
          last_attempt_at: string | null
          last_error: string | null
          mode: string
          payment_id: string
          processed_by: string | null
          processing_started_at: string | null
          processing_started_by: string | null
          property_id: string
          provider: string | null
          provider_refund_ref: string | null
          provider_status: string | null
          reason: string
          refund_number: string
          requires_deposit_clearance: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          verification_notes: string | null
          verified_at: string | null
          verified_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "refunds"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_student_can_read_notice: {
        Args: {
          _audience_type: string
          _notice_id: string
          _property_id: string
          _tenant_id: string
        }
        Returns: boolean
      }
      fn_student_charge_replay: {
        Args: { p_request_id: string; p_tenant_id: string }
        Returns: Json
      }
      fn_student_delete_check: { Args: { p_student_id: string }; Returns: Json }
      fn_student_dependency_report: {
        Args: { p_student_id: string }
        Returns: Json
      }
      fn_student_finance_access: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      fn_student_finance_counts: {
        Args: { p_property_id: string }
        Returns: Json
      }
      fn_student_finance_directory: {
        Args: {
          p_filter?: string
          p_limit?: number
          p_offset?: number
          p_property_id: string
          p_search?: string
          p_sort?: string
        }
        Returns: {
          admission_number: string
          allocation_id: string
          allocation_status: string
          archived_at: string
          bed_code: string
          deposit_snapshot_paise: number
          end_date: string
          fee_plan_id: string
          full_name: string
          has_open_allocation: boolean
          has_portal_account: boolean
          is_archived: boolean
          property_id: string
          rent_snapshot_paise: number
          room_number: string
          start_date: string
          status: string
          student_id: string
          tenant_id: string
          total_count: number
        }[]
      }
      fn_student_finance_labels: {
        Args: { p_student_ids: string[] }
        Returns: {
          admission_number: string
          allocation_id: string
          allocation_status: string
          archived_at: string
          bed_code: string
          deposit_snapshot_paise: number
          end_date: string
          fee_plan_id: string
          full_name: string
          has_open_allocation: boolean
          has_portal_account: boolean
          is_archived: boolean
          property_id: string
          rent_snapshot_paise: number
          room_number: string
          start_date: string
          status: string
          student_id: string
          tenant_id: string
        }[]
      }
      fn_student_finance_name: {
        Args: { p_student_id: string }
        Returns: string
      }
      fn_student_identity_taken: {
        Args: { p_email: string; p_phone: string; p_tenant_id: string }
        Returns: Json
      }
      fn_student_open_allocation_id: {
        Args: { p_student_id: string }
        Returns: string
      }
      fn_students_on_out_pass: {
        Args: { p_date: string; p_property_id: string }
        Returns: {
          expected_in_at: string
          gate_pass_id: string
          is_overdue: boolean
          out_at: string
          pass_number: string
          student_id: string
          tz: string
        }[]
      }
      fn_support_ticket_thread: {
        Args: { p_ticket_id: string }
        Returns: {
          author_kind: string
          author_name: string
          created_at: string
          id: string
          is_mine: boolean
          message: string
          ticket_id: string
        }[]
      }
      fn_sweep_stuck_notifications: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      fn_unregister_push_token: {
        Args: { p_expo_push_token: string }
        Returns: undefined
      }
      fn_update_guardian_details: {
        Args: {
          p_address: Json
          p_email: string
          p_full_name: string
          p_guardian_id: string
          p_occupation: string
          p_phone: string
          p_relationship?: string
          p_student_id: string
        }
        Returns: Json
      }
      fn_update_notification_preferences: {
        Args: {
          p_gate_pass_requests_all?: boolean
          p_late_returns_all?: boolean
          p_push_muted_categories?: string[]
          p_tenant_id?: string
        }
        Returns: Json
      }
      fn_update_student_details: {
        Args: {
          p_academic_institute: string
          p_academic_year: string
          p_admission_number?: string
          p_course_name: string
          p_date_of_birth: string
          p_email: string
          p_full_name: string
          p_gender: string
          p_phone: string
          p_student_id: string
        }
        Returns: Json
      }
      fn_user_can_override_reopen: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      fn_verify_refund_clearance: {
        Args: { p_decision: string; p_notes?: string; p_refund_id: string }
        Returns: {
          allocation_id: string | null
          amount_paise: number
          approved_at: string | null
          approved_by: string | null
          attempt_count: number
          client_request_id: string | null
          completed_at: string | null
          created_at: string
          currency: string
          decision_reason: string | null
          expected_completion_at: string | null
          failure_reason: string | null
          gateway_refund_id: string | null
          id: string
          initiated_at: string
          initiated_by: string
          last_attempt_at: string | null
          last_error: string | null
          mode: string
          payment_id: string
          processed_by: string | null
          processing_started_at: string | null
          processing_started_by: string | null
          property_id: string
          provider: string | null
          provider_refund_ref: string | null
          provider_status: string | null
          reason: string
          refund_number: string
          requires_deposit_clearance: boolean
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
          verification_notes: string | null
          verified_at: string | null
          verified_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "refunds"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fn_warden_guardian_access: {
        Args: { _guardian_id: string; _permission: string }
        Returns: boolean
      }
      fn_warden_student_access: {
        Args: { _permission: string; _student_id: string }
        Returns: boolean
      }
      get_user_role: {
        Args: { p_tenant_id: string; p_user_id: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      give_notice: {
        Args: {
          p_allocation_id: string
          p_reason: string
          p_remarks?: string
          p_requested_move_out_date: string
        }
        Returns: {
          activated_at: string | null
          actual_end_date: string | null
          agreement_id: string | null
          bed_id: string
          billing_cycle_day: number | null
          block_id: string | null
          client_request_id: string | null
          closed_at: string | null
          created_at: string
          created_by: string | null
          currency: string
          deleted_at: string | null
          deleted_by: string | null
          deposit_snapshot_paise: number
          expected_end_date: string | null
          fee_plan_id: string | null
          floor_id: string
          id: string
          lock_in_until: string | null
          notice_given_at: string | null
          notice_period_days: number
          notice_reason: string | null
          notice_remarks: string | null
          property_id: string
          rent_snapshot_paise: number
          requested_move_out_date: string | null
          room_id: string
          start_date: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "allocations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      has_any_tenant_role: {
        Args: { _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      has_finance_permission: {
        Args: {
          _key: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      has_operational_permission_property: {
        Args: {
          _key: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      has_operational_permission_scope: {
        Args: {
          _block_id: string
          _key: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      has_role_permission: {
        Args: {
          _default_role: Database["public"]["Enums"]["app_role"]
          _key: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      has_student_permission_for_user: {
        Args: { _default: boolean; _key: string; _user_id: string }
        Returns: boolean
      }
      has_tenant_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
      is_guardian_of_property: {
        Args: { _property_id: string; _user_id: string }
        Returns: boolean
      }
      is_guardian_of_student: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      is_hostel_admin: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      is_own_student: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      is_own_student_property: {
        Args: { _property_id: string; _user_id: string }
        Returns: boolean
      }
      is_owning_student: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      is_paying_parent: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      is_student_kyc_verified: { Args: { _user_id: string }; Returns: boolean }
      is_super_admin: { Args: { _user_id: string }; Returns: boolean }
      is_tenant_member: {
        Args: { _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      is_valid_room_media_path: { Args: { _name: string }; Returns: boolean }
      is_viewing_parent: {
        Args: { _student_id: string; _user_id: string }
        Returns: boolean
      }
      move_out_settlement: { Args: { p_allocation_id: string }; Returns: Json }
      normalize_phone: { Args: { p_phone: string }; Returns: string }
      phone_registration_state: { Args: { p_phone: string }; Returns: string }
      provisional_refund_paise: {
        Args: { p_allocation_id: string }
        Returns: number
      }
      record_manual_payment: {
        Args: {
          p_amount_paise: number
          p_cheque_date?: string
          p_invoice_id: string
          p_mode: string
          p_notes?: string
          p_offline_reference?: string
        }
        Returns: {
          amount_paise: number
          cheque_date: string | null
          client_request_id: string | null
          created_at: string
          currency: string
          id: string
          invoice_id: string | null
          metadata: NonNullable<Json>
          mode: string
          notes: string | null
          offline_reference: string | null
          paid_at: string | null
          payment_number: string
          payment_order_id: string | null
          property_id: string
          provider: string | null
          provider_order_ref: string | null
          provider_payment_ref: string | null
          recorded_by: string | null
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      request_leave: {
        Args: {
          p_end_date: string
          p_reason: string
          p_remarks?: string
          p_start_date: string
        }
        Returns: {
          allocation_id: string
          block_id: string | null
          created_at: string
          end_date: string
          id: string
          property_id: string
          reason: string
          rejection_reason: string | null
          remarks: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          start_date: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "leave_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      review_leave_request: {
        Args: {
          p_decision: string
          p_rejection_reason?: string
          p_request_id: string
        }
        Returns: {
          allocation_id: string
          block_id: string | null
          created_at: string
          end_date: string
          id: string
          property_id: string
          reason: string
          rejection_reason: string | null
          remarks: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          start_date: string
          status: string
          student_id: string
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "leave_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      search_public_properties: {
        Args: { result_limit?: number; search_query?: string }
        Returns: {
          city: string
          id: string
          name: string
          slug: string
        }[]
      }
      swap_allocation_bed: {
        Args: { p_allocation_id: string; p_new_bed_id: string }
        Returns: undefined
      }
      try_uuid: { Args: { _value: string }; Returns: string }
      warden_can_read_property: {
        Args: { _property_id: string; _tenant_id: string; _user_id: string }
        Returns: boolean
      }
      warden_can_write_scope: {
        Args: {
          _block_id: string
          _property_id: string
          _tenant_id: string
          _user_id: string
        }
        Returns: boolean
      }
    }
    Enums: {
      app_role:
        | "SUPER_ADMIN"
        | "HOSTEL_ADMIN"
        | "ACCOUNTANT"
        | "WARDEN"
        | "STUDENT"
        | "PARENT"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: [
        "SUPER_ADMIN",
        "HOSTEL_ADMIN",
        "ACCOUNTANT",
        "WARDEN",
        "STUDENT",
        "PARENT",
      ],
    },
  },
} as const
