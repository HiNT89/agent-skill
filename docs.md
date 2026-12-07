# AI Coding Skills Library
## Project Overview & Product Concept

**Version:** 1.0.0  
**Status:** Proposed  
**Category:** Developer Tools / AI Coding Infrastructure  
**Technology:** TypeScript, Node.js, npm, GitHub

---

# 1. Tổng quan dự án

## 1.1. Ý tưởng

AI Coding Skills Library là một thư viện quản lý, tổ chức và phân phối các AI Coding Skills, được xây dựng nhằm tái sử dụng kiến thức, kinh nghiệm lập trình và quy chuẩn phát triển phần mềm giữa nhiều dự án.

Thay vì phải viết lại prompt, coding rules hoặc hướng dẫn AI cho từng dự án, developer có thể xây dựng một bộ Skills tập trung, lựa chọn những Skills phù hợp và tích hợp vào bất kỳ dự án nào.

Thư viện bao gồm hai nguồn Skill chính:

- **Personal Skills:** Các Skill do cá nhân hoặc team tự nghiên cứu, xây dựng và quản lý.
- **External Skills:** Các Skill tham khảo từ những repository khác trên GitHub, được quản lý thông qua cơ chế reference.

Dự án được phát triển dưới dạng npm package, cung cấp CLI để quản lý, cấu hình, lựa chọn và cài đặt Skills vào các dự án.

Mục tiêu dài hạn là tạo ra một hệ sinh thái Coding Skills có khả năng mở rộng, độc lập với AI provider và tái sử dụng được qua nhiều dự án, nhiều framework và nhiều AI coding assistant.

## 1.2. Vấn đề cần giải quyết

Trong quá trình sử dụng AI để phát triển phần mềm, có một số vấn đề phổ biến:

1. Developer phải cung cấp lại coding conventions và kiến trúc dự án cho AI ở nhiều dự án khác nhau.
2. Prompt và hướng dẫn AI thường được lưu trữ rời rạc, khó quản lý và tái sử dụng.
3. Mỗi dự án có những quy chuẩn riêng, nhưng vẫn có nhiều kiến thức và workflow có thể dùng chung.
4. Nhiều repository GitHub đã cung cấp những Skills chất lượng, nhưng việc tìm kiếm, quản lý và tích hợp còn thiếu thống nhất.
5. Khi một Skill được cập nhật, các dự án đang sử dụng khó theo dõi thay đổi từ nguồn.
6. Các AI coding assistant có cách tổ chức và nhận diện Skills khác nhau.

AI Coding Skills Library giải quyết những vấn đề trên bằng cách cung cấp một hệ thống quản lý Skills tập trung, có cấu trúc, versioning và khả năng phân phối.

---

# 2. Mục tiêu sản phẩm

## 2.1. Mục tiêu chính

- Xây dựng một thư viện Skills có thể tái sử dụng qua nhiều dự án.
- Quản lý tập trung Personal Skills.
- Tham khảo và tích hợp External Skills từ GitHub.
- Tổ chức Skills theo lĩnh vực và công nghệ.
- Hỗ trợ lựa chọn Skills theo từng project.
- Quản lý phiên bản và nguồn gốc của từng Skill.
- Hỗ trợ nhiều AI coding assistant.
- Đảm bảo môi trường Skills có thể tái tạo giữa các máy và thành viên trong team.

## 2.2. Đối tượng sử dụng

- Frontend Developer.
- Backend Developer.
- Fullstack Developer.
- Software Engineer.
- Team phát triển phần mềm.
- Developer sử dụng AI coding assistant thường xuyên.

---

# 3. Triết lý thiết kế

Dự án được xây dựng dựa trên các nguyên tắc:

### 3.1. Reusability

Một Skill có thể được sử dụng trong nhiều dự án mà không cần viết lại.

### 3.2. Modularity

Mỗi Skill là một đơn vị độc lập, có mục đích, phạm vi và hướng dẫn riêng.

### 3.3. Source Independence

Không phụ thuộc vào một repository hoặc một nguồn Skill duy nhất.

### 3.4. AI Provider Independence

Không khóa thư viện vào một AI coding assistant cụ thể.

### 3.5. Ownership Separation

Phân biệt rõ Skills do mình sở hữu và Skills được tham khảo từ bên ngoài.

### 3.6. Reproducibility

Mỗi dự án phải có thể xác định chính xác những Skills, phiên bản và nguồn đã sử dụng.

---

# 4. Phân loại Skills

Hệ thống quản lý hai nhóm Skills chính.

## 4.1. Personal Skills

Personal Skills là những Skill do developer tự xây dựng dựa trên kiến thức, kinh nghiệm thực tế và quy chuẩn phát triển phần mềm.

Đây là tài sản chính của thư viện.

Ví dụ:

| Skill | Mô tả |
|---|---|
| react-architecture | Quy chuẩn kiến trúc React |
| nextjs-development | Quy trình phát triển Next.js |
| nestjs-architecture | Kiến trúc NestJS |
| api-design | Quy chuẩn thiết kế REST API |
| database-design | Thiết kế database |
| frontend-performance | Tối ưu hiệu năng frontend |
| backend-security | Quy chuẩn bảo mật backend |
| code-review | Quy trình review code |
| debugging | Quy trình tìm và xử lý lỗi |
| feature-development | Quy trình triển khai feature |

Personal Skills có thể:

- Tạo mới.
- Chỉnh sửa.
- Versioning.
- Phát triển theo kinh nghiệm thực tế.
- Tùy chỉnh theo nhu cầu.
- Chia sẻ hoặc phân phối cho các dự án khác.

## 4.2. External Skills

External Skills là những Skill được tham khảo từ các repository GitHub của cá nhân, tổ chức hoặc cộng đồng.

Ví dụ nguồn tham khảo:

- Anthropic Skills.
- Vercel Agent Skills.
- OpenAI Skills.
- Các repository chuyên về React, Next.js, NestJS.
- Các repository chứa coding standards, security guidelines và development workflows.

External Skills được quản lý theo cơ chế Reference.

Điều này có nghĩa:

- Không sở hữu nội dung gốc.
- Không tự ý chỉnh sửa repository nguồn.
- Lưu lại thông tin repository và đường dẫn Skill.
- Theo dõi commit và phiên bản nguồn.
- Có thể sử dụng trong các project thông qua cơ chế cài đặt snapshot.
- Có thể tạo Personal Fork nếu muốn phát triển thành phiên bản riêng.

External Skills phải được kiểm tra license và điều kiện sử dụng trước khi phân phối hoặc fork.

---

# 5. Phân loại theo lĩnh vực

Ngoài phân loại theo ownership, Skills còn được tổ chức theo lĩnh vực phát triển phần mềm.

## 5.1. Core Skills

Những Skill dùng chung cho nhiều công nghệ và dự án.

Ví dụ:

- Project Analyzer.
- Coding Conventions.
- Architecture Design.
- Code Review.
- Debugging.
- Refactoring.
- Testing Strategy.
- Documentation.

## 5.2. Frontend Skills

Tập trung vào phát triển giao diện và kiến trúc frontend.

Các nhóm công nghệ:

- ReactJS.
- Next.js.
- TypeScript.
- JavaScript.
- State Management.
- UI Component Architecture.
- Form Management.
- Frontend Performance.
- Frontend Testing.
- SEO.

## 5.3. Backend Skills

Tập trung vào kiến trúc backend, API, database và bảo mật.

Các nhóm công nghệ:

- Node.js.
- NestJS.
- API Design.
- Database Design.
- PostgreSQL.
- Prisma.
- TypeORM.
- Authentication & Authorization.
- Backend Security.
- Caching.
- Queue & Background Jobs.
- Backend Testing.

## 5.4. Workflow Skills

Các quy trình giúp AI thực hiện công việc theo từng giai đoạn.

Ví dụ:

- Feature Development.
- Bug Fixing.
- Codebase Onboarding.
- Code Refactoring.
- Pull Request Review.
- API Development.
- Database Migration.

---

# 6. Kiến trúc tổng thể

Dự án sử dụng kiến trúc Modular Monorepo kết hợp Multi-repository Skill Sources.

## 6.1. Tổng quan

Developer tương tác với hệ thống thông qua CLI.

CLI sử dụng Core Engine để:

1. Đọc cấu hình project.
2. Tìm kiếm và lựa chọn Skills.
3. Đọc thông tin từ Skill Registry.
4. Xác định nguồn của từng Skill.
5. Resolve version và commit.
6. Cài đặt Skills.
7. Sinh cấu hình cho AI coding assistant.

Kiến trúc tổng quát:

    Developer
        |
        v
    AI Skills CLI
        |
        v
    Core Engine
        |
        +-----------------------+
        |                       |
        v                       v
    Skill Registry         Project Analyzer
        |
        v
    Skill Resolver
        |
        +-----------------------+
        |                       |
        v                       v
    Personal Sources       External Sources
        |                       |
        v                       v
    Personal GitHub        Third-party GitHub
        |                       |
        +-----------+-----------+
                    |
                    v
               Installer
                    |
                    v
              AI Adapters
                    |
          +---------+---------+
          |                   |
          v                   v
        Codex             Claude Code
                    |
                    v
               Project

## 6.2. Các thành phần chính

| Thành phần | Trách nhiệm |
|---|---|
| CLI | Giao diện dòng lệnh |
| Core Engine | Điều phối nghiệp vụ |
| Skill Registry | Quản lý danh mục Skills |
| Source Manager | Quản lý nguồn Skill |
| Skill Resolver | Resolve Skills và dependencies |
| Project Analyzer | Phân tích dự án |
| Installer | Cài đặt Skills |
| Lock Manager | Quản lý lockfile |
| Validator | Kiểm tra cấu trúc và metadata |
| Adapter | Tích hợp AI coding assistant |

---

# 7. Repository Organization

Dự án sử dụng hai cấp quản lý repository.

## 7.1. Central NPM Monorepo

Repository trung tâm quản lý các package và logic của hệ thống.

```text
ai-coding-skills/
│
├── apps/
│   └── cli/
│
├── packages/
│   ├── core/
│   ├── registry/
│   ├── source-manager/
│   ├── resolver/
│   ├── analyzer/
│   ├── installer/
│   ├── lock-manager/
│   ├── validator/
│   └── adapters/
│
├── schemas/
├── presets/
├── tests/
├── docs/
│
├── package.json
├── pnpm-workspace.yaml
└── README.md
```

## 7.2. Multi-repository Skills

Nội dung Skills được quản lý trong những repository độc lập.

Ví dụ:

```text
Personal Repositories:

frontend-skills/
backend-skills/
core-skills/
workflow-skills/

External Repositories:

anthropics/skills
vercel-labs/agent-skills
openai/skills
other-community-skills
```

Central Registry quản lý metadata và nguồn của những Skills này.

Không yêu cầu tất cả Skills phải được lưu trong một repository duy nhất.

---

# 8. Skill Management

## 8.1. Skill Manifest

Mỗi Skill cần có metadata mô tả:

- Name.
- Description.
- Version.
- Category.
- Tags.
- Ownership.
- Source.
- Dependencies.
- Compatibility.
- License.

Nội dung hướng dẫn chính được lưu trong `SKILL.md`, tương thích với Agent Skills format.

Metadata mở rộng có thể được lưu trong `skill.yaml`.

## 8.2. Skill Lifecycle

Một Skill có thể trải qua các trạng thái:

```text
Discovered
    |
    v
Registered
    |
    v
Referenced
    |
    v
Resolved
    |
    v
Installed
    |
    v
Updated
```

Đối với External Skills, hệ thống không sở hữu nội dung gốc.

Đối với Personal Skills, developer có quyền chỉnh sửa và quản lý version.

## 8.3. Source Tracking

Hệ thống cần lưu:

- Source repository.
- Skill path.
- Git reference.
- Resolved commit SHA.
- Skill version nếu có.
- License.
- Integrity checksum.
- Thời điểm kiểm tra nguồn gần nhất.

Mục tiêu là biết chính xác một Skill đến từ đâu và dự án đang sử dụng phiên bản nào.

---

# 9. Reference, Import và Fork

Ba cơ chế cần được phân biệt rõ.

### Reference

Tham chiếu đến Skill gốc trên GitHub.

- Không sửa nội dung gốc.
- Không tạo bản fork.
- Theo dõi commit nguồn.
- Có thể materialize snapshot khi cài đặt vào project.

Đây là chiến lược chính của dự án.

### Import

Tải một snapshot của Skill về local để sử dụng độc lập.

- Giữ lại thông tin nguồn.
- Không tự động đồng bộ nội dung.
- Phải tuân thủ license.

### Fork

Tạo một Personal Skill dựa trên External Skill.

- Có danh tính riêng.
- Có version riêng.
- Giữ attribution và upstream metadata.
- Có thể tùy chỉnh và phát triển độc lập.
- Có thể so sánh với upstream để đồng bộ thủ công.

Không tự động ghi đè Personal Skills khi nguồn bên ngoài cập nhật.

---

# 10. Project Integration

Mỗi project có một cấu hình riêng để lựa chọn những Skills cần thiết.

Ví dụ:

```yaml
schemaVersion: 1

project:
  name: real-estate-platform
  type: fullstack

skills:
  include:
    - project-analyzer
    - react-best-practices
    - nestjs-development
    - api-design
    - code-review

  exclude: []

agents:
  codex: true
  claude-code: true

settings:
  requireLockfile: true
  autoResolveDependencies: true
```

Hệ thống hỗ trợ các preset:

- React.
- Next.js.
- NestJS.
- Fullstack.
- Custom.

Project có thể lựa chọn Personal Skills và External Skills trong cùng một cấu hình.

## 10.1. Project Structure

```text
my-project/
│
├── .ai-skills/
│   ├── config.yaml
│   └── lock.yaml
│
├── .agents/
│   └── skills/
│       ├── react-best-practices/
│       ├── project-analyzer/
│       └── code-review/
│
├── AGENTS.md
└── src/
```

Các thư mục và file tích hợp được sinh theo convention của từng AI coding assistant.

---

# 11. Versioning và Reproducibility

Mỗi project có một lockfile ghi lại chính xác những Skills đang sử dụng.

Lockfile lưu:

- Skill name.
- Ownership.
- Source repository.
- Skill path.
- Git reference.
- Resolved commit SHA.
- Version.
- Integrity checksum.
- Dependencies.
- License.

Khi cài đặt:

1. Đọc project config.
2. Đọc lockfile.
3. Tải đúng commit.
4. Kiểm tra checksum.
5. Validate Skill.
6. Cài đặt vào project.
7. Sinh cấu hình AI adapter.

Không tự động sử dụng phiên bản mới hơn nếu lockfile đã tồn tại.

Điều này giúp các developer trong cùng team sử dụng cùng một bộ Skills.

---

# 12. CLI Experience

CLI là phương thức tương tác chính với hệ thống.

Các nhóm lệnh:

| Command | Chức năng |
|---|---|
| `acs init` | Khởi tạo cấu hình |
| `acs analyze` | Phân tích dự án |
| `acs source add` | Đăng ký nguồn |
| `acs source list` | Liệt kê nguồn |
| `acs skill search` | Tìm kiếm Skill |
| `acs skill list` | Liệt kê Skills |
| `acs skill reference` | Tham chiếu Skill bên ngoài |
| `acs skill import` | Import Skill |
| `acs skill fork` | Tạo Personal Skill từ nguồn ngoài |
| `acs add` | Thêm Skill vào project |
| `acs remove` | Gỡ Skill khỏi project |
| `acs install` | Cài đặt theo lockfile |
| `acs update` | Kiểm tra và cập nhật Skills |
| `acs preset apply` | Áp dụng preset |
| `acs adapter generate` | Sinh cấu hình AI tool |
| `acs doctor` | Kiểm tra cấu hình |

Executable đề xuất: `acs`.

---

# 13. AI Coding Assistant Compatibility

Dự án không phụ thuộc vào một AI coding assistant.

Hệ thống sử dụng Adapter Pattern để chuyển đổi cấu hình và cài đặt Skills theo convention của từng công cụ.

Các mục tiêu tích hợp ban đầu:

- OpenAI Codex.
- Claude Code.
- Các AI coding tools hỗ trợ Agent Skills hoặc quy chuẩn tương thích.

Skill Core cần giữ tính trung lập, không chứa logic đặc thù của một AI provider.

---

# 14. Security và License Management

External Skills được xem là nguồn dữ liệu không đáng tin cậy mặc định.

Các nguyên tắc:

- Không tự động chạy script từ External Skills.
- Không tự động cài dependency bên ngoài.
- Kiểm tra repository và commit.
- Kiểm tra license.
- Kiểm tra đường dẫn file.
- Kiểm tra symbolic links.
- Không cho phép nội dung Skill tự cấp quyền thực thi.
- Yêu cầu xác nhận đối với thao tác có rủi ro.

Việc reference một Skill không đồng nghĩa với quyền phân phối lại nội dung Skill đó.

---

# 15. Roadmap phát triển

## Phase 1 – Core Foundation

Mục tiêu: Xây dựng nền tảng quản lý Skills.

- Monorepo setup.
- Core domain models.
- Skill schema.
- Personal Skill management.
- Local source management.
- CLI initialization.

## Phase 2 – External Skill Reference

Mục tiêu: Kết nối các nguồn Skill từ GitHub.

- GitHub source manager.
- Repository tracking.
- Skill discovery.
- Reference workflow.
- Commit resolution.
- License tracking.

## Phase 3 – Resolver & Lockfile

Mục tiêu: Quản lý phiên bản và tái tạo môi trường.

- Skill dependency resolver.
- Lockfile.
- Integrity verification.
- Deterministic installation.

## Phase 4 – AI Tool Integration

Mục tiêu: Đưa Skills vào môi trường coding assistant.

- Codex adapter.
- Claude Code adapter.
- Instruction generation.
- Skill directory management.

## Phase 5 – Advanced Skill Management

Mục tiêu: Hoàn thiện trải nghiệm quản lý.

- Project Analyzer.
- Skill presets.
- Import/Fork.
- Upstream comparison.
- Validation.
- Doctor command.

## Phase 6 – Ecosystem Expansion

Các hướng phát triển trong tương lai:

- Web dashboard.
- Team skill management.
- Private Skill Registry.
- Skill Marketplace.
- Skill quality scoring.
- Community contributions.
- Skill version compatibility management.

---

# 16. MVP Scope

Phiên bản đầu tiên không cần triển khai toàn bộ tính năng.

MVP tập trung vào:

1. Quản lý Personal Skills.
2. Đăng ký nhiều GitHub repositories.
3. Reference External Skills.
4. Đọc và validate SKILL.md.
5. Resolve Git commit.
6. Cài đặt Skills vào project.
7. Tạo project configuration.
8. Tạo lockfile.
9. Hỗ trợ Codex và Claude Code.

Chưa cần:

- Web application.
- Marketplace.
- Database server.
- AI-powered Skill recommendation.
- Automated Skill generation.
- Complex multi-agent execution.

---

# 17. Định hướng dài hạn

AI Coding Skills Library hướng đến trở thành một hệ thống quản lý kiến thức và quy trình lập trình dành cho AI coding assistants.

Giá trị cốt lõi không nằm ở số lượng Skills mà ở khả năng:

- Tập hợp kiến thức chất lượng từ nhiều nguồn.
- Xây dựng và tích lũy coding standards riêng.
- Tái sử dụng kiến thức qua nhiều dự án.
- Quản lý nguồn gốc và version.
- Chia sẻ tiêu chuẩn phát triển giữa các developer.
- Giảm thời gian hướng dẫn AI.
- Duy trì chất lượng code nhất quán.

**Product Vision:**

Build a reusable, source-independent and AI-provider-independent coding skills ecosystem that enables developers to organize, discover, manage and reuse software engineering knowledge across projects.

---

# 18. Kết luận

AI Coding Skills Library không đơn thuần là một tập hợp các file Markdown.

Đây là một hệ thống quản lý Skills có cấu trúc, bao gồm:

- Skill Library.
- Source Registry.
- Skill Resolver.
- Project Configuration.
- Version Management.
- Lockfile.
- Installation Engine.
- AI Tool Adapters.

Bằng cách kết hợp Personal Skills và External Skills theo mô hình Multi-repository, hệ thống có thể vừa tích lũy kiến thức riêng vừa tận dụng được những đóng góp chất lượng từ cộng đồng.

Mục tiêu cuối cùng là giúp developer xây dựng một bộ coding knowledge có thể tái sử dụng lâu dài, thay vì phải bắt đầu lại từ đầu ở mỗi dự án.